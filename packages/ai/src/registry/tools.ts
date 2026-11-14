import type { Scope } from "@ii/database";
import { can, type Permission, type Role } from "@ii/shared";
import { z, type ZodType } from "zod";
import { AiError } from "../errors";
import { inSpan } from "../observability/tracing";
import type { ToolSpec } from "../providers/types";

/**
 * Tool registry (spec 02 Req 6). A tool enforces permissions and tenant scope itself: the runtime
 * gives it a workspace `Scope` (a short transaction opened per call) and the acting user's role;
 * nothing about scope or identity comes from the model. Model-supplied input is validated, and
 * every failure is returned to the agent as a structured error rather than thrown (Req 6.3).
 */

export type ToolDefinition<I = unknown, O = unknown> = {
  id: string;
  description: string;
  input: ZodType<I>;
  output: ZodType<O>;
  permission: Permission;
  timeoutMs: number;
  sideEffects: boolean;
  run(input: I, ctx: { scope: Scope; signal: AbortSignal }): Promise<O>;
};

/**
 * A definition with any input/output types, for heterogeneous lists. `any` is needed because the
 * input type is used both covariantly (schema) and contravariantly (`run`), so no single concrete
 * type accepts every tool; the registry validates each input with the tool's own schema.
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyToolDefinition = ToolDefinition<any, any>;

/** Runs `fn` inside withWorkspace() for the run's workspace (the runtime supplies it). */
export type ScopeRunner = <T>(fn: (scope: Scope) => Promise<T>) => Promise<T>;

export type ToolCallContext = {
  withScope: ScopeRunner;
  /** The acting user's role in the workspace; null (no user) can't use permissioned tools. */
  role: Role | null;
  signal: AbortSignal;
};

export type ToolErrorCode =
  "TOOL_UNKNOWN" | "TOOL_NOT_ALLOWED" | "TOOL_INPUT_INVALID" | "TOOL_TIMEOUT" | "TOOL_FAILED";

export type ToolResult =
  | { ok: true; output: unknown }
  | { ok: false; error: { code: ToolErrorCode; message: string; issues?: string[] } };

const ID_RE = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/;
/** Function-tool names allow letters, digits, _ and - only, so dots in IDs become "__". */
export const toolName = (id: string) => id.replaceAll(".", "__");

function issuesOf(error: z.ZodError): string[] {
  return error.issues
    .slice(0, 10)
    .map((i) => `${i.path.length ? i.path.join(".") : "(root)"}: ${i.message}`);
}

export class ToolRegistry {
  private readonly byId = new Map<string, ToolDefinition>();
  private readonly byName = new Map<string, ToolDefinition>();

  constructor(tools: Iterable<AnyToolDefinition> = []) {
    for (const t of tools) this.add(t);
  }

  add<I, O>(tool: ToolDefinition<I, O>): void {
    const where = `tool ${tool.id}`;
    if (!ID_RE.test(tool.id)) throw new AiError("REGISTRY_INVALID", `${where}: invalid id`);
    if (this.byId.has(tool.id)) throw new AiError("REGISTRY_INVALID", `${where}: defined twice`);
    if (!tool.description.trim())
      throw new AiError("REGISTRY_INVALID", `${where}: description is required`);
    if (!Number.isInteger(tool.timeoutMs) || tool.timeoutMs < 1) {
      throw new AiError("REGISTRY_INVALID", `${where}: timeoutMs must be a positive integer`);
    }
    try {
      z.toJSONSchema(tool.input);
    } catch {
      throw new AiError(
        "REGISTRY_INVALID",
        `${where}: the input schema can't be expressed as JSON Schema`,
      );
    }
    const t = tool as unknown as ToolDefinition;
    this.byId.set(tool.id, t);
    this.byName.set(toolName(tool.id), t);
  }

  has(id: string): boolean {
    return this.byId.has(id);
  }

  get(id: string): ToolDefinition {
    const t = this.byId.get(id);
    if (!t) throw new AiError("REGISTRY_INVALID", `unknown tool ${id}`);
    return t;
  }

  /** The model-facing definitions for an agent's allowed tools. */
  specs(ids: readonly string[]): ToolSpec[] {
    return ids.map((id) => {
      const t = this.get(id);
      return {
        name: toolName(t.id),
        description: t.description,
        parameters: z.toJSONSchema(t.input) as Record<string, unknown>,
      };
    });
  }

  /** The tool ID for a model-facing name, or null. */
  idForName(name: string): string | null {
    return this.byName.get(name)?.id ?? null;
  }

  /**
   * Run one tool call from the model. `allowed` is the agent's allow-list (Req 4.4). Arguments are
   * the model's JSON string. Never throws for tool or input problems; a run cancellation throws.
   */
  async execute(
    name: string,
    rawArguments: string,
    allowed: readonly string[],
    ctx: ToolCallContext,
  ): Promise<ToolResult> {
    const tool = this.byName.get(name);
    if (!tool) return fail("TOOL_UNKNOWN", `There is no tool called "${name.slice(0, 64)}".`);
    return inSpan("tool.call", { "ai.tool_id": tool.id }, async (span) => {
      const t0 = performance.now();
      const done = (r: ToolResult): ToolResult => {
        span.set({
          "ai.status": r.ok ? "ok" : r.error.code,
          "ai.latency_ms": Math.round(performance.now() - t0),
        });
        return r;
      };
      if (!allowed.includes(tool.id))
        return done(fail("TOOL_NOT_ALLOWED", `This agent may not use ${name}.`));
      if (!ctx.role || !can(ctx.role, tool.permission)) {
        return done(fail("TOOL_NOT_ALLOWED", `The acting user lacks the permission for ${name}.`));
      }
      let json: unknown;
      try {
        json = JSON.parse(rawArguments);
      } catch {
        return done(fail("TOOL_INPUT_INVALID", "The tool arguments were not valid JSON."));
      }
      const input = tool.input.safeParse(json);
      if (!input.success) {
        return done({
          ok: false,
          error: {
            code: "TOOL_INPUT_INVALID",
            message: "The tool arguments didn't match the schema.",
            issues: issuesOf(input.error),
          },
        });
      }
      if (ctx.signal.aborted) throw new AiError("RUN_CANCELLED", "The run was cancelled.");
      const timeout = AbortSignal.timeout(tool.timeoutMs);
      const signal = AbortSignal.any([ctx.signal, timeout]);
      try {
        const output = await raceAbort(
          ctx.withScope((scope) => tool.run(input.data, { scope, signal })),
          signal,
        );
        const checked = tool.output.safeParse(output);
        // An output that breaks the tool's own contract is a bug in the tool, not the model's fault.
        if (!checked.success)
          return done(fail("TOOL_FAILED", `${name} returned an invalid result.`));
        return done({ ok: true, output: checked.data });
      } catch {
        if (ctx.signal.aborted) throw new AiError("RUN_CANCELLED", "The run was cancelled.");
        if (timeout.aborted) return done(fail("TOOL_TIMEOUT", `${name} took too long.`));
        return done(fail("TOOL_FAILED", `${name} failed.`));
      }
    });
  }
}

function fail(code: ToolErrorCode, message: string): ToolResult {
  return { ok: false, error: { code, message } };
}

/** Reject as soon as `signal` aborts, even if the work ignores the signal. */
function raceAbort<T>(work: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    work.then(
      (v) => {
        signal.removeEventListener("abort", onAbort);
        resolve(v);
      },
      (e: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(e);
      },
    );
  });
}
