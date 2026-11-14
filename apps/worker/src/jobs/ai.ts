import { isAiError, type AiRuntime } from "@ii/ai";
import { updateDocument, withWorkspace, type Database } from "@ii/database";
import { DocumentJobPayload, WorkflowJobPayload } from "@ii/validation";
import type { Job } from "pg-boss";
import type { Logger } from "pino";

/**
 * AI jobs (spec 02 Req 7, spec 04 Req 5 and 8.4):
 * - `ai.workflow.run`: execute or continue one run. Workflow failures end in the run's status,
 *   so the job itself only fails (and retries) on infrastructure errors.
 * - `ai.workflow.run.failed`: the dead letter queue; the run is marked failed, releasing its budget.
 * - `cv.parse`: start the `cv.parse` workflow for an extracted document (idempotent by document).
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
  return { outcome: result.status, code: result.errorCode ?? undefined };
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
