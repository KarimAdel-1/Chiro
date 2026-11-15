import "server-only";
import {
  countLivePlanItems,
  latestWorkflowRunFor,
  type InterviewPlan,
  type Scope,
  type WorkflowRun,
} from "@ii/database";
import type { PrepStatusView } from "@ii/validation";

/**
 * The shown generation status (spec 05 design "Status: PrepStatus derived from the run", Req 4.7).
 * There is no status column, so nothing can be left stuck: the status is derived from the latest
 * linked workflow run, the plan's start error and whether the plan has content.
 *
 * | first match                                                                 | status  |
 * | run queued                                                                  | queued  |
 * | run running or awaiting_human                                               | running |
 * | newest of (run failed/cancelled after generated_at) and (start error after) | failed  |
 * | generated_at set, or live items                                             | ready   |
 * | otherwise                                                                   | none    |
 */

const SAFE_CODE = /^[A-Za-z][A-Za-z0-9_]{2,40}$/;
const safeCode = (code: string | null | undefined) =>
  code && SAFE_CODE.test(code) ? code : "WORKFLOW_FAILED";

type PlanState = Pick<
  InterviewPlan,
  "generatedAt" | "startErrorCode" | "startErrorAt" | "updatedAt"
>;

export function toPrepView(
  plan: PlanState | null,
  liveItems: number,
  run: WorkflowRun | null,
  now = new Date(),
): PrepStatusView {
  if (run?.status === "queued") return { status: "queued", updatedAt: run.updatedAt.toISOString() };
  if (run?.status === "running" || run?.status === "awaiting_human") {
    return { status: "running", updatedAt: run.updatedAt.toISOString() };
  }
  const generatedAt = plan?.generatedAt ?? null;
  const after = (d: Date | null | undefined): d is Date =>
    Boolean(d) && (!generatedAt || d!.getTime() > generatedAt.getTime());
  const runFailed =
    run && (run.status === "failed" || run.status === "cancelled") && after(run.createdAt)
      ? { at: run.updatedAt, code: safeCode(run.errorCode) }
      : null;
  const startFailed =
    plan?.startErrorCode && after(plan.startErrorAt)
      ? { at: plan.startErrorAt!, code: safeCode(plan.startErrorCode) }
      : null;
  const failed =
    runFailed && startFailed
      ? runFailed.at.getTime() >= startFailed.at.getTime()
        ? runFailed
        : startFailed
      : (runFailed ?? startFailed);
  if (failed)
    return { status: "failed", errorCode: failed.code, updatedAt: failed.at.toISOString() };
  if (generatedAt || liveItems > 0) {
    return { status: "ready", updatedAt: (generatedAt ?? plan!.updatedAt).toISOString() };
  }
  return { status: "none", updatedAt: (plan?.updatedAt ?? now).toISOString() };
}

/** The status of an interview's plan (`interview.prep` runs, keyed by `interviewId`). */
export async function prepStatusFor(
  scope: Scope,
  interviewId: string,
  plan: InterviewPlan | null,
): Promise<PrepStatusView> {
  const run = await latestWorkflowRunFor(scope, "interview.prep", "interviewId", interviewId);
  const live = plan ? await countLivePlanItems(scope, plan.id) : 0;
  return toPrepView(plan, live, run);
}

/** The status of an application's coverage-only analysis (`interview.cv_analysis` runs). */
export async function analysisStatusFor(
  scope: Scope,
  applicationId: string,
  plan: InterviewPlan | null,
): Promise<PrepStatusView> {
  const run = await latestWorkflowRunFor(
    scope,
    "interview.cv_analysis",
    "applicationId",
    applicationId,
  );
  return toPrepView(plan, 0, run);
}
