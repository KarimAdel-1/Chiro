import { AiError, isAiError, type AiRuntime } from "@ii/ai";
import {
  getDocument,
  getWorkflowRun,
  listApplicationsForCandidate,
  getCurrentAssessment,
  getInterview,
  getSession,
  getPlanForInterview,
  latestWorkflowRunFor,
  setPlanStartError,
  updateDocument,
  withWorkspace,
  type Database,
} from "@ii/database";
import {
  DocumentJobPayload,
  InterviewJobPayload,
  SessionJobPayload,
  WorkflowJobPayload,
} from "@ii/validation";
import type { Job } from "pg-boss";
import type { Logger } from "pino";

/**
 * AI jobs (spec 02 Req 7, spec 04 Req 5 and 8.4):
 * - `ai.workflow.run`: execute or continue one run. Workflow failures end in the run's status,
 *   so the job itself only fails (and retries) on infrastructure errors.
 * - `ai.workflow.run.failed`: the dead letter queue; the run is marked failed, releasing its budget.
 * - `cv.parse`: start the `cv.parse` workflow for an extracted document (idempotent by document).
 * - `interview.prep.start`: start the `interview.prep` workflow for a newly scheduled interview
 *   (spec 05 Req 4.1), the runs the scheduling transaction can't start itself.
 * Logs carry IDs and codes only.
 */

export type AiJobDeps = { db: Database; ai: AiRuntime; logger: Logger };
type JobInfo = Pick<Job<unknown>, "id" | "data" | "retryCount"> & { retryLimit: number };

const system = (workspaceId: string) => ({ workspaceId, userId: null });

export async function processWorkflowRun(deps: AiJobDeps, job: Pick<Job<unknown>, "id" | "data">) {
  const parsed = WorkflowJobPayload.safeParse(job.data);
  if (!parsed.success) return { outcome: "invalid_payload" as const };
  const { workspaceId, runId } = parsed.data;
  const result = await deps.ai.runner.execute(system(workspaceId), runId);
  deps.logger.info(
    { jobId: job.id, runId, status: result.status, code: result.errorCode ?? undefined },
    "ai.workflow.run done",
  );
  if (result.status === "succeeded")
    await analyseAfterParse(deps, workspaceId, runId).catch((err: unknown) =>
      deps.logger.warn(
        { runId, code: isAiError(err) ? err.code : "error" },
        "cv analysis not started",
      ),
    );
  return { outcome: result.status, code: result.errorCode ?? undefined };
}

/**
 * The owner (29 Nov 2026): no "Analyse CV" click. Once a CV is parsed, compare it with the
 * requirements of every job the candidate is in (an active stage). Idempotent per parse run.
 */
async function analyseAfterParse(deps: AiJobDeps, workspaceId: string, runId: string) {
  const apps = await withWorkspace(deps.db, system(workspaceId), async (s) => {
    const run = await getWorkflowRun(s, runId);
    if (run?.type !== "cv.parse") return [];
    const documentId = run.inputRef.documentId;
    if (typeof documentId !== "string") return [];
    const doc = await getDocument(s, documentId);
    if (!doc) return [];
    return (await listApplicationsForCandidate(s, doc.candidateId, null)).filter(
      (a) => a.stageKind === "active",
    );
  });
  for (const a of apps) {
    const { run, created } = await deps.ai.runner.start(
      system(workspaceId),
      "interview.cv_analysis",
      { applicationId: a.id },
      { idempotencyKey: `interview.cv_analysis:${a.id}:auto:${runId}` },
    );
    deps.logger.info({ runId: run.id, applicationId: a.id, created }, "cv analysis started");
  }
}

export async function processWorkflowRunFailed(
  deps: AiJobDeps,
  job: Pick<Job<unknown>, "id" | "data">,
) {
  const parsed = WorkflowJobPayload.safeParse(job.data);
  if (!parsed.success) return { outcome: "invalid_payload" as const };
  const run = await deps.ai.runner.fail(
    system(parsed.data.workspaceId),
    parsed.data.runId,
    "WORKFLOW_TIMEOUT",
  );
  deps.logger.warn(
    { jobId: job.id, runId: parsed.data.runId, changed: Boolean(run) },
    "ai.workflow.run dead-lettered",
  );
  return { outcome: run ? ("failed" as const) : ("skipped" as const) };
}

export async function processCvParse(deps: AiJobDeps, job: JobInfo) {
  const parsed = DocumentJobPayload.safeParse(job.data);
  if (!parsed.success) return { outcome: "invalid_payload" as const };
  const { workspaceId, documentId } = parsed.data;
  try {
    const { run, created } = await deps.ai.runner.start(
      system(workspaceId),
      "cv.parse",
      { documentId },
      {
        idempotencyKey: `cv.parse:${documentId}`,
      },
    );
    deps.logger.info({ jobId: job.id, documentId, runId: run.id, created }, "cv.parse started");
    return { outcome: created ? ("started" as const) : ("exists" as const), runId: run.id };
  } catch (err) {
    const lastAttempt = job.retryCount >= job.retryLimit;
    // Busy: try again later (pg-boss backoff). Over budget: say so on the document; a person can
    // upload again once the limit allows.
    if (isAiError(err, "CONCURRENCY_LIMIT") && !lastAttempt) throw err;
    if (isAiError(err, "CONCURRENCY_LIMIT") || isAiError(err, "BUDGET_EXCEEDED")) {
      const code = isAiError(err, "BUDGET_EXCEEDED") ? "ai_budget_exceeded" : "ai_busy";
      await withWorkspace(deps.db, system(workspaceId), (s) =>
        updateDocument(s, documentId, { errorCode: code }),
      );
      deps.logger.warn({ jobId: job.id, documentId, code }, "cv.parse not started");
      return { outcome: "refused" as const, code };
    }
    throw err;
  }
}

/**
 * `assessment.start` (spec 03 D15): start the analysis of a completed session, once. Skipped when
 * the session is gone or not completed, already has an assessment, or a run is active; the
 * idempotency key makes a retried start return the same run. Busy → retry with backoff.
 */
export async function processAssessmentStart(deps: AiJobDeps, job: JobInfo) {
  const parsed = SessionJobPayload.safeParse(job.data);
  if (!parsed.success) return { outcome: "invalid_payload" as const };
  const { workspaceId, sessionId } = parsed.data;
  const state = await withWorkspace(deps.db, system(workspaceId), async (s) => {
    const session = await getSession(s, sessionId);
    const interview = session?.interviewId
      ? await getInterview(s, session.interviewId, { kind: "all" })
      : null;
    return {
      session,
      applicationId: interview?.applicationId ?? null,
      current: session ? await getCurrentAssessment(s, sessionId) : null,
      run: await latestWorkflowRunFor(s, "assessment.analyse", "sessionId", sessionId),
    };
  });
  const skip = (reason: string) => {
    deps.logger.info({ jobId: job.id, sessionId, reason }, "assessment.start skipped");
    return { outcome: "skipped" as const, reason };
  };
  if (!state.session) return skip("gone");
  if (state.session.status !== "completed") return skip("not_completed");
  if (state.current) return skip("assessed");
  if (state.run && ["queued", "running", "awaiting_human"].includes(state.run.status))
    return skip("run_active");
  try {
    const started = await deps.ai.runner.start(
      system(workspaceId),
      "assessment.analyse",
      { sessionId, applicationId: state.applicationId },
      { idempotencyKey: `assessment:${sessionId}:auto` },
    );
    deps.logger.info(
      { jobId: job.id, sessionId, runId: started.run.id, created: started.created },
      "assessment started",
    );
    return { outcome: started.created ? ("started" as const) : ("exists" as const) };
  } catch (err) {
    if (isAiError(err, "CONCURRENCY_LIMIT") && job.retryCount < job.retryLimit) throw err;
    if (isAiError(err, "CONCURRENCY_LIMIT") || isAiError(err, "BUDGET_EXCEEDED")) {
      deps.logger.warn(
        { jobId: job.id, sessionId, code: startErrorCode(err) },
        "assessment not started",
      );
      return { outcome: "refused" as const, code: startErrorCode(err) };
    }
    throw err;
  }
}

/** Why a start was refused, as a safe code on the plan (`start_error_code`). */
function startErrorCode(err: unknown): string {
  if (isAiError(err, "BUDGET_EXCEEDED")) return "ai_budget_exceeded";
  if (isAiError(err, "CONCURRENCY_LIMIT")) return "ai_busy";
  return "ai_start_failed";
}

/**
 * `interview.prep.start` (spec 05 design "Specs and start paths"): start the plan for a newly
 * scheduled interview, once. Idempotent: skipped when the interview is gone or no longer
 * `scheduled`, when its plan already has a persisted generation, or while a run (for example one
 * a person started) is active; the run's idempotency key makes a retried start return the same
 * run. Busy before the last attempt → retry with backoff. A budget refusal, or any refusal on the
 * last attempt, is recorded on the plan as `start_error_code` so the screen shows `failed` with a
 * safe code instead of waiting forever; a later successful start clears it.
 */
export async function processInterviewPrepStart(deps: AiJobDeps, job: JobInfo) {
  const parsed = InterviewJobPayload.safeParse(job.data);
  if (!parsed.success) return { outcome: "invalid_payload" as const };
  const { workspaceId, interviewId } = parsed.data;
  const state = await withWorkspace(deps.db, system(workspaceId), async (s) => {
    const interview = await getInterview(s, interviewId, { kind: "all" });
    const plan = interview ? await getPlanForInterview(s, interviewId) : null;
    const run = await latestWorkflowRunFor(s, "interview.prep", "interviewId", interviewId);
    return { interview, plan, run };
  });
  const { interview, plan, run } = state;
  const skip = (reason: string) => {
    deps.logger.info({ jobId: job.id, interviewId, reason }, "interview.prep.start skipped");
    return { outcome: "skipped" as const, reason };
  };
  if (!interview || !plan) return skip("gone");
  if (interview.status !== "scheduled") return skip("not_scheduled");
  if (plan.generation || plan.generatedAt) return skip("generated");
  if (
    run &&
    (run.status === "queued" || run.status === "running" || run.status === "awaiting_human")
  ) {
    return skip("run_active");
  }
  try {
    const started = await deps.ai.runner.start(
      system(workspaceId),
      "interview.prep",
      {
        interviewId,
        applicationId: interview.applicationId,
        mode: "generate",
        questionCount: plan.questionCount,
        mixTechnicalPct: plan.mixTechnicalPct,
      },
      { idempotencyKey: `interview.prep:${interviewId}:scheduled` },
    );
    if (plan.startErrorCode !== null) {
      await withWorkspace(deps.db, system(workspaceId), (s) => setPlanStartError(s, plan.id, null));
    }
    deps.logger.info(
      { jobId: job.id, interviewId, runId: started.run.id, created: started.created },
      "interview.prep started",
    );
    return {
      outcome: started.created ? ("started" as const) : ("exists" as const),
      runId: started.run.id,
    };
  } catch (err) {
    const lastAttempt = job.retryCount >= job.retryLimit;
    const budget = isAiError(err, "BUDGET_EXCEEDED");
    // Busy, or an unexpected error: let pg-boss retry, unless this was the last attempt.
    if (!budget && !lastAttempt) throw err;
    const code = startErrorCode(err);
    await withWorkspace(deps.db, system(workspaceId), (s) => setPlanStartError(s, plan.id, code));
    deps.logger.warn(
      {
        jobId: job.id,
        interviewId,
        code,
        error: err instanceof AiError ? err.code : (err as { name?: string })?.name,
      },
      "interview.prep not started",
    );
    return { outcome: "refused" as const, code };
  }
}
