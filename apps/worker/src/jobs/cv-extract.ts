import {
  getDocument,
  updateDocument,
  withWorkspace,
  type CandidateDocument,
  type Database,
} from "@ii/database";
import { StorageError, type Storage } from "@ii/storage";
import { DocumentJobPayload, JOBS } from "@ii/validation";
import { sql } from "drizzle-orm";
import { fromDrizzle, type Job, type PgBoss } from "pg-boss";
import type { Logger } from "pino";
import { extractCvText } from "../cv/extract-text";

/**
 * `cv.extract` (spec 04 design, "Worker jobs"; Req 8.1–8.3).
 *
 *   load + claim (uploaded → extracting) → read the file → extract → store text and enqueue
 *   `cv.parse` in one transaction, or mark `extraction_failed` with a safe code.
 *
 * Idempotent: a document that is already `extracted` or `extraction_failed` is left alone, and a
 * retry after a crash picks up an `extracting` document again.
 *
 * A document never stays "extracting":
 *  - an error on the job's final attempt (per the job's own `retryLimit`, i.e. what pg-boss
 *    will really do) marks it failed before the error is reported;
 *  - attempts that never return (worker crash, expiry) end in the `cv.extract.failed` dead
 *    letter queue, whose handler marks the document failed (`processCvExtractFailed`).
 *
 * Logs carry IDs and outcome codes only, never CV content.
 */

export type CvExtractOutcome =
  "extracted" | "failed" | "skipped_missing" | "skipped_done" | "invalid_payload";

export type CvExtractDeps = { db: Database; storage: Storage; boss: PgBoss; logger: Logger };

type JobInfo = Pick<Job<unknown>, "id" | "data" | "retryCount"> & { retryLimit: number };

export async function processCvExtract(
  deps: CvExtractDeps,
  job: JobInfo,
): Promise<{ outcome: CvExtractOutcome; code?: string }> {
  const parsed = DocumentJobPayload.safeParse(job.data);
  if (!parsed.success) {
    deps.logger.warn({ jobId: job.id }, "cv.extract: invalid payload");
    return { outcome: "invalid_payload" };
  }
  const { workspaceId, documentId } = parsed.data;
  const ctx = { workspaceId, userId: null };
  const lastAttempt = job.retryCount >= job.retryLimit;

  try {
    const claimed = await withWorkspace(deps.db, ctx, async (s) => {
      const doc = await getDocument(s, documentId, { forUpdate: true });
      if (!doc) return "missing" as const;
      if (doc.status === "extracted" || doc.status === "extraction_failed") return "done" as const;
      if (doc.status === "uploaded") await updateDocument(s, documentId, { status: "extracting" });
      return doc;
    });
    if (claimed === "missing") return { outcome: "skipped_missing" };
    if (claimed === "done") return { outcome: "skipped_done" };
    const doc: CandidateDocument = claimed;

    const bytes = await deps.storage.getObject({ workspaceId }, { key: doc.storageKey });
    const result = await extractCvText(bytes, doc.mime);
    await finish(deps, ctx, documentId, result);
    deps.logger.info(
      {
        jobId: job.id,
        documentId,
        outcome: result.ok ? "extracted" : "failed",
        ...(result.ok ? {} : { code: result.code }),
      },
      "cv.extract done",
    );
    return result.ok ? { outcome: "extracted" } : { outcome: "failed", code: result.code };
  } catch (err) {
    const code = err instanceof StorageError ? "storage_unavailable" : "extraction_error";
    deps.logger.warn({ jobId: job.id, documentId, code, lastAttempt }, "cv.extract attempt failed");
    if (!lastAttempt) throw err; // pg-boss retries with backoff
    await markFailed(deps.db, ctx, documentId, code);
    return { outcome: "failed", code };
  }
}

/**
 * Dead letter handler: `cv.extract` gave up without its handler finishing (the worker died or
 * the attempt expired). Mark the document failed so the screen stops showing it as pending.
 */
export async function processCvExtractFailed(
  deps: Pick<CvExtractDeps, "db" | "logger">,
  job: Pick<Job<unknown>, "id" | "data">,
): Promise<{ outcome: "failed" | "skipped" | "invalid_payload" }> {
  const parsed = DocumentJobPayload.safeParse(job.data);
  if (!parsed.success) return { outcome: "invalid_payload" };
  const { workspaceId, documentId } = parsed.data;
  const changed = await markFailed(
    deps.db,
    { workspaceId, userId: null },
    documentId,
    "extraction_timeout",
  );
  deps.logger.warn({ jobId: job.id, documentId, changed }, "cv.extract dead-lettered");
  return { outcome: changed ? "failed" : "skipped" };
}

/** Mark a document failed unless it already finished. Returns whether it changed. */
async function markFailed(
  db: Database,
  ctx: { workspaceId: string; userId: null },
  documentId: string,
  code: string,
): Promise<boolean> {
  return withWorkspace(db, ctx, async (s) => {
    const doc = await getDocument(s, documentId, { forUpdate: true });
    if (!doc || doc.status === "extracted" || doc.status === "extraction_failed") return false;
    await updateDocument(s, documentId, { status: "extraction_failed", errorCode: code });
    return true;
  });
}

async function finish(
  deps: CvExtractDeps,
  ctx: { workspaceId: string; userId: null },
  documentId: string,
  result: { ok: true; text: string } | { ok: false; code: string },
): Promise<void> {
  await withWorkspace(deps.db, ctx, async (s) => {
    const doc = await getDocument(s, documentId, { forUpdate: true });
    // Deleted meanwhile, or finished by another attempt: nothing to do.
    if (!doc || doc.status !== "extracting") return;
    if (result.ok) {
      await updateDocument(s, documentId, {
        status: "extracted",
        extractedText: result.text,
        errorCode: null,
      });
      // Same transaction: the parse job exists only if the text was stored.
      await deps.boss.send(
        JOBS.cvParse,
        { workspaceId: ctx.workspaceId, documentId },
        { db: fromDrizzle(s.tx, sql) },
      );
    } else {
      await updateDocument(s, documentId, { status: "extraction_failed", errorCode: result.code });
    }
  });
}
