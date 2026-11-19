import {
  AgentExecutor,
  AgentRegistry,
  ToolRegistry,
  unlimitedBudget,
  type AnyAgentDefinition,
} from "@ii/ai";
import { randomUUID } from "node:crypto";
import { appendFileSync } from "node:fs";
import type { EvalContext } from "../types";

/**
 * Run one product agent on a case: in fixtures mode the recorded output is replayed through the
 * fake provider; in live mode the real model answers under the eval budget. Returns the output,
 * or null if the agent failed (counted as a schema failure by the suites).
 */
export async function runAgent<O>(
  agent: AnyAgentDefinition,
  input: unknown,
  recorded: unknown,
  ctx: EvalContext,
): Promise<O | null> {
  if (ctx.fixtures) ctx.fixtures.script({ kind: "json", value: recorded });
  const tools = new ToolRegistry();
  const executor = new AgentExecutor({
    gateway: ctx.gateway,
    agents: new AgentRegistry([agent], { prompts: ctx.prompts, tools }),
    prompts: ctx.prompts,
    tools,
  });
  try {
    const res = await executor.run<O>(agent.id, input, {
      workspace: { workspaceId: randomUUID(), userId: null },
      role: "owner",
      workflowRunId: null,
      budget: ctx.mode === "live" ? ctx.budget : unlimitedBudget("eval"),
      signal: new AbortController().signal,
      withScope: () => Promise.reject(new Error("evals have no database")),
      language: ctx.language,
    });
    // EVAL_DUMP=<file>: append each output, to read what a live run wrote (e.g. its language).
    if (process.env.EVAL_DUMP)
      appendFileSync(
        process.env.EVAL_DUMP,
        JSON.stringify({ agent: agent.id, output: res.output }) + "\n",
      );
    return res.output;
  } catch {
    return null;
  }
}
