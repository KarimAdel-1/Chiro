import { createHash } from "node:crypto";
import {
  getCachedEmbeddings,
  getKbDocument,
  putCachedEmbeddings,
  replaceKbChunks,
  setChunkEmbeddings,
  setKbDocumentStatus,
  withWorkspace,
  type Database,
  type Scope,
  type WorkspaceContext,
} from "@ii/database";
import { isAiError } from "../errors";
import type { AiGateway, CallContext } from "../gateway/gateway";
import { chunkText, type ChunkOptions } from "./chunk";

/**
 * Knowledge-document ingestion (spec 02 Req 9.2, 9.5–9.6): chunk → store chunks (full-text index
 * is a generated column) → embed only what the cache doesn't have → store embeddings. Idempotent:
 * running it again replaces the document's chunks. Text extraction happens before this (the
 * worker's extractors); this gets the extracted text.
 *
 * Runs as a worker job once the worker has AI configuration (wired with the first workflow that
 * uses the knowledge base). Requires pgvector (ADR-022).
 */

const sha256 = (s: string) => createHash("sha256").update(s).digest("hex");

export type IngestResult = { chunks: number; embedded: number; fromCache: number };

export async function ingestDocument(
  deps: { db: Database; gateway: AiGateway },
  workspace: WorkspaceContext,
  documentId: string,
  text: string,
  call: Omit<CallContext, "workspace" | "prompt">,
  opts: ChunkOptions = {},
): Promise<IngestResult> {
  const scoped = <T>(fn: (s: Scope) => Promise<T>) => withWorkspace(deps.db, workspace, fn);
  const chunks = chunkText(text, opts).map((c) => ({ ...c, contentHash: sha256(c.text) }));
  const model = deps.gateway.modelFor("embedding");

  const stored = await scoped(async (s) => {
    if (!(await getKbDocument(s, documentId))) return null;
    await setKbDocumentStatus(s, documentId, "ingesting");
    return replaceKbChunks(
      s,
      documentId,
      chunks.map((c) => ({
        ordinal: c.ordinal,
        text: c.text,
        sourceLocation: c.location,
        contentHash: c.contentHash,
      })),
    );
  });
  if (!stored) throw new Error("knowledge document not found in this workspace");

  try {
    const hashes = [...new Set(chunks.map((c) => c.contentHash))];
    const cached = await scoped((s) => getCachedEmbeddings(s, model, hashes));
    const missing = hashes.filter((h) => !cached.has(h));
    const textByHash = new Map(chunks.map((c) => [c.contentHash, c.text]));
    // The model call runs outside any transaction (no transaction open while waiting on it).
    const vectors = missing.length
      ? await deps.gateway.embed(
          { ...call, workspace, prompt: null },
          missing.map((h) => textByHash.get(h)!),
        )
      : [];
    const fresh = new Map(missing.map((h, i) => [h, vectors[i]!]));
    await scoped(async (s) => {
      await putCachedEmbeddings(
        s,
        model,
        [...fresh].map(([contentHash, embedding]) => ({ contentHash, embedding })),
      );
      await setChunkEmbeddings(
        s,
        model,
        stored.map((c) => ({
          chunkId: c.id,
          embedding: cached.get(c.contentHash) ?? fresh.get(c.contentHash)!,
        })),
      );
      await setKbDocumentStatus(s, documentId, "ready");
    });
    return {
      chunks: stored.length,
      embedded: missing.length,
      fromCache: hashes.length - missing.length,
    };
  } catch (err) {
    await scoped((s) =>
      setKbDocumentStatus(s, documentId, "failed", isAiError(err) ? err.code : "INGEST_FAILED"),
    ).catch(() => {});
    throw err;
  }
}
