import { PERMISSIONS_LIST, type Permission } from "@ii/shared";
import { z, type ZodType } from "zod";
import { TIERS, type Tier } from "../config/models";
import { AiError } from "../errors";
import type { PromptRegistry, PromptVariables } from "./prompts";
import type { ToolRegistry } from "./tools";

/**
 * Agent registry (spec 02 Req 4). An agent is versioned configuration, not ad-hoc code: its
 * prompt, tier, tools, schemas, limits and permissions are declared here and checked at startup,
 * so a reference to an unknown prompt or tool fails before anything runs (Req 4.2).
 */
export type AgentDefinition<I = unknown, O = unknown> = {
  id: string;
  version: number;
  description: string;
  tier: Exclude<Tier, "embedding">;
  prompt: { id: string; version: number };
  input: ZodType<I>;
  output: ZodType<O>;
  /** Tool IDs the agent may call (Req 4.4). */
  tools: readonly string[];
  /** Model turns allowed in the tool loop (Req 4.5). */
  maxIterations: number;
  budget: { maxInputTokens: number; maxOutputTokens: number; maxCostUsd: number };
  /** Per model call. */
  timeoutMs: number;
  retry: { maxAttempts: number };
  /** The acting user needs all of these to run the agent. */
  permissions: readonly Permission[];
  /**
   * ADR-035: the prompt variable where the part that changes between calls begins; the input
   * before it is a cache point (with the instructions, which always are).
   */
  cacheBefore?: string;
  /** Maps validated input to the prompt's variables. Default: the input object itself. */
  promptVariables?: (input: I) => PromptVariables;
};
// Budget semantics: `maxOutputTokens` is the cap on each model call (Req 2.1) and `maxInputTokens`
// the largest estimated input of any one call; `maxCostUsd` caps the whole agent run, across tool
// iterations, and also draws on the workflow's budget.

/** Any input/output types, for heterogeneous lists (same reason as `AnyToolDefinition`). */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export type AnyAgentDefinition = AgentDefinition<any, any>;

const Definition = z.strictObject({
  id: z.string().regex(/^[a-z][a-z0-9_]*(\.[a-z0-9_]+)*$/),
  version: z.number().int().min(1),
  description: z.string().trim().min(1),
  tier: z.enum(TIERS).exclude(["embedding"]),
  prompt: z.strictObject({ id: z.string().min(1), version: z.number().int().min(1) }),
  input: z.custom<ZodType>((v) => v instanceof z.ZodType, "a Zod schema"),
  output: z.custom<ZodType>((v) => v instanceof z.ZodType, "a Zod schema"),
  tools: z.array(z.string().min(1)).readonly(),
  maxIterations: z.number().int().min(1).max(20),
  budget: z.strictObject({
    maxInputTokens: z.number().int().positive(),
    maxOutputTokens: z.number().int().positive(),
    maxCostUsd: z.number().positive().max(5),
  }),
  timeoutMs: z.number().int().min(1_000).max(300_000),
  retry: z.strictObject({ maxAttempts: z.number().int().min(1).max(5) }),
  permissions: z.array(z.enum(PERMISSIONS_LIST)).readonly(),
  cacheBefore: z
    .string()
    .regex(/^[a-z][a-z0-9_]*$/)
    .optional(),
  promptVariables: z
    .custom<(input: unknown) => PromptVariables>((v) => typeof v === "function", "a function")
    .optional(),
});

export class AgentRegistry {
  private readonly byKey = new Map<string, AgentDefinition>();
  private readonly latest = new Map<string, AgentDefinition>();

  /** Validates every definition and its references; throws `REGISTRY_INVALID` listing all problems. */
  constructor(
    definitions: Iterable<AnyAgentDefinition>,
    deps: { prompts: PromptRegistry; tools: ToolRegistry },
  ) {
    const problems: string[] = [];
    for (const raw of definitions) {
      const d = raw as AgentDefinition;
      const where = `agent ${String(d.id)}@v${String(d.version)}`;
      const parsed = Definition.safeParse(d);
      if (!parsed.success) {
        problems.push(
          ...parsed.error.issues.map(
            (i) => `${where}: ${i.path.join(".") || "(root)"} ${i.message}`,
          ),
        );
        continue;
      }
      const key = `${d.id}@v${d.version}`;
      if (this.byKey.has(key)) problems.push(`${where}: defined twice`);
      if (!deps.prompts.has(d.prompt.id, d.prompt.version)) {
        problems.push(`${where}: unknown prompt ${d.prompt.id}@v${d.prompt.version}`);
      }
      for (const t of d.tools) if (!deps.tools.has(t)) problems.push(`${where}: unknown tool ${t}`);
      if (new Set(d.tools).size !== d.tools.length)
        problems.push(`${where}: a tool is listed twice`);
      this.byKey.set(key, d);
      const prev = this.latest.get(d.id);
      if (!prev || prev.version < d.version) this.latest.set(d.id, d);
    }
    if (problems.length) {
      throw new AiError(
        "REGISTRY_INVALID",
        `Invalid agent registry:\n${problems.map((p) => `  - ${p}`).join("\n")}`,
        { problems },
      );
    }
  }

  /** A specific version, or the latest when `version` is omitted. */
  get(id: string, version?: number): AgentDefinition {
    const d = version === undefined ? this.latest.get(id) : this.byKey.get(`${id}@v${version}`);
    if (!d)
      throw new AiError("REGISTRY_INVALID", `unknown agent ${id}${version ? `@v${version}` : ""}`);
    return d;
  }

  all(): AgentDefinition[] {
    return [...this.byKey.values()];
  }
}
