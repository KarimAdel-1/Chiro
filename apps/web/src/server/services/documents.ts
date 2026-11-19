import "server-only";
import { createHash, randomUUID } from "node:crypto";
import { getDocument, insertDocument, recordAudit, type Scope } from "@ii/database";
import { cvKindForMime, errors, matchesMagicBytes, safeFileName, type Role } from "@ii/shared";
import { buildKey, type Storage } from "@ii/storage";
import { JOBS } from "@ii/validation";
import type { DocumentView } from "@/lib/views/candidates";
import { requireVisibleCandidate } from "./candidates";
import { enqueue } from "../jobs";

/** Signed links to view an original CV last 5 minutes (Req 7.4: at most 15). */
export const DOCUMENT_URL_TTL_SECONDS = 300;

/**
 * Store an uploaded CV (Req 7.1–7.5): check the declared type against the magic bytes, hash it,
 * write it to private storage, then insert the document row, the audit event and the
 * `cv.extract` job in the request's transaction. If that transaction doesn't commit (a step
 * fails, or the COMMIT itself), `onRollback` deletes the stored file again. Storage keys never
 * leave the server.
 */
export async function uploadCv(
  scope: Scope,
  role: Role,
  storage: Storage,
  input: { candidateId: string; bytes: Uint8Array; contentType: string; fileName: string | null },
  /** Called with a cleanup that must run if the transaction doesn't commit (withApi's onRollback). */
  onRollback: (fn: () => Promise<void>) => void,
): Promise<DocumentView> {
  const userId = scope.ctx.userId;
  if (!userId) throw errors.unauthenticated();
  await requireVisibleCandidate(scope, role, input.candidateId);

  const kind = cvKindForMime(input.contentType);
  if (!kind) throw errors.unsupportedFile();
  if (!matchesMagicBytes(kind, input.bytes)) {
    throw errors.unsupportedFile(
      kind === "pdf"
        ? "This file isn't a valid PDF. Upload a PDF or Word (.docx) file."
        : "This file isn't a valid Word document. Upload a PDF or Word (.docx) file.",
    );
  }

  const workspaceId = scope.ctx.workspaceId;
  const documentId = randomUUID();
  const key = buildKey(workspaceId, "candidates", input.candidateId, "documents", documentId);
  const sha256 = createHash("sha256").update(input.bytes).digest("hex");
  const originalName = safeFileName(input.fileName, kind);

  // Registered before the write, so a file is never left behind: whether a step below fails or
  // the COMMIT fails later, the transaction rolls back and the stored object is deleted.
  onRollback(() => storage.deleteObject({ workspaceId }, { key }));
  await storage.putObject(
    { workspaceId },
    { key, body: input.bytes, contentType: input.contentType },
  );
  const row = await insertDocument(scope, {
    id: documentId,
    candidateId: input.candidateId,
    storageKey: key,
    mime: input.contentType,
    sizeBytes: input.bytes.byteLength,
    sha256,
    originalName,
    uploadedBy: userId,
  });
  await recordAudit(scope, {
    action: "document.uploaded",
    resourceType: "candidate_document",
    resourceId: documentId,
    // IDs, type and size only (Req 7.5): no file name, no content.
    metadata: {
      candidateId: input.candidateId,
      mime: input.contentType,
      sizeBytes: row.sizeBytes,
    },
  });
  await enqueue(scope, JOBS.cvExtract, { workspaceId, documentId });
  return {
    id: row.id,
    kind: row.kind,
    mime: row.mime,
    sizeBytes: row.sizeBytes,
    originalName: row.originalName,
    status: row.status,
    errorCode: row.errorCode,
    textSource: null,
    textWarning: false,
    createdAt: row.createdAt.toISOString(),
    analysis: null,
  };
}

/** A short-lived link to the original file, audited as a view (Req 7.4). */
export async function documentViewUrl(
  scope: Scope,
  role: Role,
  storage: Storage,
  input: { candidateId: string; documentId: string },
): Promise<{ url: string; expiresAt: string }> {
  await requireVisibleCandidate(scope, role, input.candidateId);
  const doc = await getDocument(scope, input.documentId, { candidateId: input.candidateId });
  if (!doc) throw errors.notFound("Document");
  const signed = await storage.signDownload(
    { workspaceId: scope.ctx.workspaceId },
    { key: doc.storageKey, ttlSeconds: DOCUMENT_URL_TTL_SECONDS },
  );
  await recordAudit(scope, {
    action: "document.viewed",
    resourceType: "candidate_document",
    resourceId: doc.id,
    metadata: { candidateId: input.candidateId },
  });
  return { url: signed.url, expiresAt: signed.expiresAt.toISOString() };
}
