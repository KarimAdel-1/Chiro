import { z } from "zod";

/**
 * The product's workflows without their graphs: what a process needs to **start** a run (input
 * schema, budget, fan-out limit). The web app uses these; the worker adds the graphs
 * (`createAiRuntime`). Input is IDs only (stored as `input_ref`).
 */
export const WORKFLOW_SPECS = {
  /** Spec 04 Req 5: draft a rubric for a role. */
  "rubric.draft": {
    type: "rubric.draft",
    input: z.strictObject({ roleId: z.uuid() }),
    budgetUsd: 0.2,
    maxConcurrency: 1,
  },
  /** Spec 04 Req 8.4–8.7: structure an extracted CV into a profile. */
  "cv.parse": {
    type: "cv.parse",
    input: z.strictObject({ documentId: z.uuid() }),
    budgetUsd: 0.2,
    maxConcurrency: 1,
  },
} as const;

export type WorkflowType = keyof typeof WORKFLOW_SPECS;

/** Spend and concurrency for workspaces without their own limits (spec.md §14 open decision 3). */
export const DEFAULT_AI_LIMITS = {
  dailyCostLimitUsd: 5,
  monthlyCostLimitUsd: 50,
  maxConcurrentRuns: 5,
} as const;
