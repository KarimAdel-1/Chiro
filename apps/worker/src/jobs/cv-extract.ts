import {
  getDocument,
  updateDocument,
  withWorkspace,
  type CandidateDocument,
  type Database,
} from "@ii/database";
import type { Storage } from "@ii/storage";
import { DocumentJobPayload, JOB_QUEUE_OPTIONS, JOBS } from "@ii/validation";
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
 * retry after a crash picks up an `extracting` document again. Storage errors are retried by
 * pg-boss; on the last attempt the document is marked failed so it never stays "extracting".
 * Logs carry IDs and outcome codes only, never CV content.
 */

export type CvExtractOutcome =
  "extracted" | "failed" | "skipped_missing" | "skipped_done" | "invalid_payload";

export type CvExtractDeps = { db: Database; storage: Storage; boss: PgBoss; logger: Logger };

export async function processCvExtract(
  deps: CvExtractDeps,
  job: Pick<Job<unknown>, "id" | "data" | "retryCount">,
): Promise<{ outcome: CvExtractOutcome; code?: string }> {
  const parsed = DocumentJobPayload.safeParse(job.data);
  if (!parsed.success) {
    deps.logger.warn({ jobId: job.id }, "cv.extract: invalid payload");
    return { outcome: "invalid_payload" };
  }
  const { workspaceId, documentId } = parsed.data;
  const ctx = { workspaceId, userId: null };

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

  let bytes: Uint8Array;
  try {
    bytes = await deps.storage.getObject({ workspaceId }, { key: doc.storageKey });
  } catch (err) {
    const lastAttempt = job.retryCount >= JOB_QUEUE_OPTIONS[JOBS.cvExtract].retryLimit;
    deps.logger.warn({ jobId: job.id, documentId, lastAttempt }, "cv.extract: storage read failed");
    if (!lastAttempt) throw err; // pg-boss retries with backoff
    await finish(deps, ctx, documentId, { ok: false, code: "storage_unavailable" });
    return { outcome: "failed", code: "storage_unavailable" };
  }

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
