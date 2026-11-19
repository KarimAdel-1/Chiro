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
import { MAX_OCR_PAGES, type OcrDocumentResult } from "@ii/ai";
import { cvKindForMime } from "@ii/shared";
import { MAX_TEXT_CHARS, extractCvText, normalizeText } from "../cv/extract-text";
import { renderPdfPages } from "../cv/render-pages";
import { checkTextQuality, type TextQuality } from "../cv/text-quality";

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

/** Reads page images with the vision model (`ocrDocument`); null when AI isn't configured. */
export type OcrReader = (
  workspace: { workspaceId: string; userId: null },
  documentId: string,
  pages: readonly string[],
) => Promise<OcrDocumentResult>;

export type CvExtractDeps = {
  db: Database;
  storage: Storage;
  boss: PgBoss;
  logger: Logger;
  ocr?: OcrReader | null;
};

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
    const result = await readCv(deps, ctx, documentId, bytes, doc.mime);
    await finish(deps, ctx, documentId, result);
    deps.logger.info(
      {
        jobId: job.id,
        documentId,
        outcome: result.ok ? "extracted" : "failed",
        ...(result.ok
          ? { source: result.source, quality: result.quality.reasons }
          : { code: result.code }),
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

/** What reading a CV produced: the text and where it came from, or a safe failure code. */
export type CvReadResult =
  | {
      ok: true;
      text: string;
      source: "extracted" | "ocr";
      quality: TextQuality & { before?: TextQuality };
    }
  | { ok: false; code: string; quality?: TextQuality };

/**
 * Extract, check the text, and fall back to OCR when a PDF's text is missing or unusable
 * (spec 04 Req 15.1–15.5, ADR-024):
 *  - good text: stored as extracted;
 *  - a PDF with no text or failing the check, and AI configured: pages are rendered and read
 *    by the vision model; the OCR text must pass the same check;
 *  - OCR not available: as before (`no_text`, or the extracted text with its quality result);
 *  - OCR failed: the specific code, except that a merely fragmented text layer (all the words,
 *    out of order) is still better than nothing and is kept.
 */
export async function readCv(
  deps: CvExtractDeps,
  ctx: { workspaceId: string; userId: null },
  documentId: string,
  bytes: Uint8Array,
  mime: string,
): Promise<CvReadResult> {
  const extracted = await extractCvText(bytes, mime);
  const quality = extracted.ok ? checkTextQuality(extracted.text, extracted.pages) : undefined;
  const needsOcr =
    cvKindForMime(mime) === "pdf" && (extracted.ok ? !quality!.ok : extracted.code === "no_text");
  const asExtracted = (): CvReadResult =>
    extracted.ok
      ? { ok: true, text: extracted.text, source: "extracted", quality: quality! }
      : { ok: false, code: extracted.code };
  if (!needsOcr || !deps.ocr) return asExtracted();

  const keepOnFailure = (code: string): CvReadResult =>
    extracted.ok && quality!.reasons.every((r) => r === "fragmented")
      ? asExtracted()
      : { ok: false, code, ...(quality ? { quality } : {}) };

  const rendered = await renderPdfPages(bytes, { maxPages: MAX_OCR_PAGES });
  if (!rendered.ok)
    return keepOnFailure(rendered.code === "pdf_encrypted" ? "pdf_encrypted" : "ocr_failed");
  const read = await deps.ocr(ctx, documentId, rendered.pages);
  if (!read.ok) return keepOnFailure(read.code);
  const pages = read.pages.flatMap((p) => (p.ok ? [p.text] : []));
  if (!pages.length) return keepOnFailure("ocr_unreadable");
  const text = normalizeText(pages.join("\n\n"));
  if (text.length > MAX_TEXT_CHARS) return keepOnFailure("text_too_long");
  const ocrQuality = checkTextQuality(text, pages.length);
  // OCR text is one line per line, so only the character and word checks apply to it.
  const usable = !ocrQuality.reasons.some((r) => r !== "fragmented");
  if (!usable) return keepOnFailure("ocr_unreadable");
  return {
    ok: true,
    text,
    source: "ocr",
    quality: { ...ocrQuality, ...(quality ? { before: quality } : {}) },
  };
}

async function finish(
  deps: CvExtractDeps,
  ctx: { workspaceId: string; userId: null },
  documentId: string,
  result: CvReadResult,
): Promise<void> {
  await withWorkspace(deps.db, ctx, async (s) => {
    const doc = await getDocument(s, documentId, { forUpdate: true });
    // Deleted meanwhile, or finished by another attempt: nothing to do.
    if (!doc || doc.status !== "extracting") return;
    if (result.ok) {
      await updateDocument(s, documentId, {
        status: "extracted",
        extractedText: result.text,
        textSource: result.source,
        textQuality: result.quality,
        errorCode: null,
      });
      // Same transaction: the parse job exists only if the text was stored.
      await deps.boss.send(
        JOBS.cvParse,
        { workspaceId: ctx.workspaceId, documentId },
        { db: fromDrizzle(s.tx, sql) },
      );
    } else {
      await updateDocument(s, documentId, {
        status: "extraction_failed",
        errorCode: result.code,
        textQuality: result.quality ?? null,
      });
    }
  });
}
