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
  /**
   * Spec 05 Req 4: the interview plan (coverage, claims, gaps, questions, key points). Input is
   * IDs and settings only; `applicationId` lets candidate deletion find the run.
   */
  "interview.prep": {
    type: "interview.prep",
    input: z.strictObject({
      interviewId: z.uuid(),
      applicationId: z.uuid(),
      mode: z.enum(["generate", "more", "regenerate"]),
      /** Target live questions after this run. */
      questionCount: z.int().min(3).max(20),
      mixTechnicalPct: z.int().min(0).max(100).multipleOf(10),
    }),
    budgetUsd: 0.3,
    maxConcurrency: 2,
  },
  /** Spec 05 Req 11.2: CV coverage of an application without scheduling an interview. */
  "interview.cv_analysis": {
    type: "interview.cv_analysis",
    input: z.strictObject({ applicationId: z.uuid() }),
    budgetUsd: 0.1,
    maxConcurrency: 2,
  },
  /** Spec 06 Req 30.5 (D17): a fictional persona with a synthetic CV for one role. */
  "practice.persona": {
    type: "practice.persona",
    input: z.strictObject({
      roleId: z.uuid(),
      seniority: z.enum(["junior", "mid", "senior", "lead"]),
    }),
    budgetUsd: 0.1,
    maxConcurrency: 1,
  },
  /**
   * Spec 03: the post-interview analysis of one finished session (D1). `applicationId` (null for
   * practice) lets candidate deletion find the run.
   */
  "assessment.analyse": {
    type: "assessment.analyse",
    input: z.strictObject({ sessionId: z.uuid(), applicationId: z.uuid().nullable() }),
    budgetUsd: 0.6,
    maxConcurrency: 4,
  },
  /** Spec 03 Req 8, D14: differences between 2–5 candidates' confirmed ratings. */
  "assessment.compare": {
    type: "assessment.compare",
    input: z.strictObject({
      roleId: z.uuid(),
      applicationIds: z.array(z.uuid()).min(2).max(5),
    }),
    budgetUsd: 0.15,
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
