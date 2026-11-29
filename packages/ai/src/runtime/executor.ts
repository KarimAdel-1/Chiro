import type { WorkspaceContext } from "@ii/database";
import { can, type Role } from "@ii/shared";
import { AiError } from "../errors";
import type { BudgetHandle } from "../gateway/budget";
import { estimateInputTokens, usdToMicros } from "../gateway/cost";
import type { AiGateway, CallContext } from "../gateway/gateway";
import { inSpan } from "../observability/tracing";
import type { Message } from "../providers/types";
import type { AgentDefinition, AgentRegistry } from "../registry/agents";
import type { PromptRegistry, PromptVariables } from "../registry/prompts";
import type { ScopeRunner, ToolRegistry, ToolResult } from "../registry/tools";
import { wrapUntrusted } from "../safety/untrusted";

/**
 * The agent executor (spec 02 Req 4.4–4.5, 6.3; design.md "Agent executor"). One agent run:
 * check permissions → validate input → render the prompt → loop { model turn → run allowed tools
 * in parallel → append results } until the model returns output that passes the agent's schema,
 * or the iteration cap. Each turn builds a new message list; nothing is mutated in place.
 */

export type AgentRunContext = {
  workspace: WorkspaceContext;
  /** The acting user's role; null for system jobs (no user-permissioned agents or tools). */
  role: Role | null;
  workflowRunId: string | null;
  /** The workflow's budget (or a per-request one). The agent gets a child of it. */
  budget: BudgetHandle;
  signal: AbortSignal;
  /** Opens a short withWorkspace() transaction for each tool call. */
  withScope: ScopeRunner;
  /** ADR-029: the role's interview language; model-written text comes back in it. */
  language?: string;
};

export type ToolCallRecord = { tool: string; status: "ok" | ToolErrorStatus };
type ToolErrorStatus = Extract<ToolResult, { ok: false }>["error"]["code"];

export type AgentRunResult<O> = {
  output: O;
  agent: { id: string; version: number };
  prompt: { id: string; version: number; hash: string };
  /** Model turns used (1 = answered without tools). */
  iterations: number;
  /** Every tool call the model asked for, including rejected ones (Req 4.4). */
  toolCalls: ToolCallRecord[];
  costMicros: number;
};

export class AgentExecutor {
  constructor(
    private readonly deps: {
      gateway: AiGateway;
      agents: AgentRegistry;
      prompts: PromptRegistry;
      tools: ToolRegistry;
    },
  ) {}

  async run<O = unknown>(
    agentId: string,
    rawInput: unknown,
    ctx: AgentRunContext,
    opts: { version?: number } = {},
  ): Promise<AgentRunResult<O>> {
    const agent = this.deps.agents.get(agentId, opts.version) as AgentDefinition<unknown, O>;
    return inSpan(
      "agent.run",
      {
        "ai.workspace_id": ctx.workspace.workspaceId,
        "ai.workflow_run_id": ctx.workflowRunId ?? undefined,
        "ai.agent_id": agent.id,
        "ai.agent_version": agent.version,
        "ai.prompt_id": agent.prompt.id,
        "ai.prompt_version": agent.prompt.version,
      },
      async (span) => {
        const result = await this.execute(agent, rawInput, ctx);
        span.set({ "ai.cost_micros": result.costMicros, "ai.attempt": result.iterations });
        return result;
      },
    );
  }

  private async execute<O>(
    agent: AgentDefinition<unknown, O>,
    rawInput: unknown,
    ctx: AgentRunContext,
  ): Promise<AgentRunResult<O>> {
    const missing = agent.permissions.filter((p) => !ctx.role || !can(ctx.role, p));
    if (missing.length) {
      throw new AiError("AGENT_NOT_ALLOWED", `The acting user can't run ${agent.id}.`, { missing });
    }
    const parsed = agent.input.safeParse(rawInput);
    if (!parsed.success) {
      throw new AiError("AGENT_INPUT_INVALID", `Invalid input for ${agent.id}.`, {
        issues: parsed.error.issues.slice(0, 10).map((i) => i.path.join(".") || "(root)"),
      });
    }
    const vars = agent.promptVariables
      ? agent.promptVariables(parsed.data)
      : (parsed.data as PromptVariables);
    const rendered = this.deps.prompts.render(agent.prompt.id, agent.prompt.version, vars, {
      language: ctx.language,
      ...(agent.cacheBefore ? { cacheBefore: agent.cacheBefore } : {}),
    });
    const prompt = { id: rendered.id, version: rendered.version, hash: rendered.hash };

    const budget = ctx.budget.child(
      { maxCostMicros: usdToMicros(agent.budget.maxCostUsd) },
      `agent ${agent.id}`,
    );
    const call: CallContext = {
      workspace: ctx.workspace,
      workflowRunId: ctx.workflowRunId,
      agent: { id: agent.id, version: agent.version },
      prompt,
      budget,
      signal: ctx.signal,
      timeoutMs: agent.timeoutMs,
      retry: agent.retry,
    };
    const tools = agent.tools.length ? this.deps.tools.specs(agent.tools) : undefined;
    const schemaName = agent.id.replace(/[^A-Za-z0-9_-]/g, "_");
    const toolCalls: ToolCallRecord[] = [];
    let messages: readonly Message[] = [
      { role: "user", content: rendered.input, cacheBreakpointAt: rendered.stableInputChars },
    ];

    for (let iteration = 1; iteration <= agent.maxIterations; iteration++) {
      // Per-call input cap (agent budget): refuse before the gateway estimates cost.
      const estimate = estimateInputTokens({
        instructions: rendered.instructions,
        messages,
        tools,
      });
      if (estimate > agent.budget.maxInputTokens) {
        throw new AiError(
          "BUDGET_EXCEEDED",
          `The input for ${agent.id} exceeds its token budget.`,
          {
            budget: `agent ${agent.id}`,
            estimateInputTokens: estimate,
          },
        );
      }
      const step = await this.deps.gateway.step(call, {
        tier: agent.tier,
        instructions: rendered.instructions,
        messages: [...messages],
        schema: agent.output,
        schemaName,
        maxOutputTokens: agent.budget.maxOutputTokens,
        tools,
      });
      if (step.type === "output") {
        return {
          output: step.value,
          agent: { id: agent.id, version: agent.version },
          prompt,
          iterations: iteration,
          toolCalls,
          costMicros: budget.spentMicros,
        };
      }

      const results = await Promise.all(
        step.calls.map((c) =>
          this.deps.tools.execute(c.name, c.arguments, agent.tools, {
            withScope: ctx.withScope,
            role: ctx.role,
            signal: ctx.signal,
          }),
        ),
      );
      step.calls.forEach((c, i) => {
        const r = results[i]!;
        toolCalls.push({
          tool: this.deps.tools.idForName(c.name) ?? "(unknown)",
          status: r.ok ? "ok" : r.error.code,
        });
      });
      // A new list each turn: the model's calls, then each result as untrusted data (tool output
      // can carry CV or transcript text back to the model).
      messages = [
        ...messages,
        ...step.calls.map((c): Message => ({
          role: "tool_call",
          callId: c.callId,
          name: c.name,
          arguments: c.arguments,
        })),
        ...step.calls.map((c, i): Message => ({
          role: "tool_result",
          callId: c.callId,
          content: wrapUntrusted("tool", `result-${iteration}-${i}`, JSON.stringify(results[i])),
        })),
      ];
    }
    throw new AiError(
      "AGENT_ITERATION_LIMIT",
      `${agent.id} used all ${agent.maxIterations} turns without an answer.`,
      {
        toolCalls: toolCalls.length,
      },
    );
  }
}
