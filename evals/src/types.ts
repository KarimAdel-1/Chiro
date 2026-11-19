import type { AiGateway, BudgetHandle, PromptRegistry } from "@ii/ai";
import type { FakeLlmProvider } from "@ii/ai/testing";
import type { ZodType } from "zod";

/**
 * Evaluation harness types (spec 02 Req 11). A suite evaluates one agent on a versioned dataset
 * of synthetic cases. In fixtures mode each case replays a recorded model response through the
 * fake provider, so CI runs are free and deterministic; in live mode the same cases call the real
 * model under an explicit budget.
 */

export type EvalMode = "fixtures" | "live";

export type EvalContext = {
  mode: EvalMode;
  gateway: AiGateway;
  prompts: PromptRegistry;
  budget: BudgetHandle;
  /** Fixtures mode only: the provider to script with each case's recorded response. */
  fixtures: FakeLlmProvider | null;
  /** ADR-029: run the agents as for a role in this interview language (`--language`). */
  language?: string;
};

/** Each metric is a fraction in [0, 1]; higher is better. */
export type CaseScore = { metrics: Record<string, number>; passed: boolean; note?: string };

export type EvalSuite<C> = {
  id: string;
  /** The agent and prompt this suite measures (recorded in the report and baseline, Req 11.3). */
  agent: { id: string; version: number };
  prompt: { id: string; version: number };
  /** Path relative to `evals/datasets`. */
  dataset: string;
  caseSchema: ZodType<C>;
  caseId(c: C): string;
  /** Minimum mean per metric; below any of them the run fails. */
  thresholds: Record<string, number>;
  /** Cases to leave out in a mode, e.g. fixture-only cases in live runs. */
  skip?(c: C, ctx: EvalContext): boolean;
  run(c: C, ctx: EvalContext): Promise<CaseScore>;
};

// eslint-disable-next-line @typescript-eslint/no-explicit-any -- heterogeneous suite lists
export type AnyEvalSuite = EvalSuite<any>;

export type SuiteResult = {
  suite: string;
  agent: { id: string; version: number };
  prompt: { id: string; version: number; templateHash: string };
  model: string;
  mode: EvalMode;
  cases: number;
  metrics: Record<string, number>;
  failedCases: string[];
};

export type Baseline = Omit<SuiteResult, "failedCases"> & { recordedAt: string };

export type Comparison = {
  suite: string;
  passed: boolean;
  /** Per metric: current, baseline (if any), threshold, and whether it passed. */
  rows: {
    metric: string;
    value: number;
    baseline: number | null;
    threshold: number | null;
    ok: boolean;
  }[];
  problems: string[];
};
