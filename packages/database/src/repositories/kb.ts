import { createHash } from "node:crypto";
import { and, asc, desc, eq, inArray, sql } from "drizzle-orm";
import type { Transaction } from "../client";
import { isUuid, type Scope } from "../context";
import { kbChunks, kbDocuments, type KbChunk, type KbDocument } from "../schema";

/**
 * Knowledge documents, chunks and the embedding cache (spec 02 Req 9). The `embedding` columns
 * exist only where pgvector is installed (ADR-022), so they're read and written with SQL here
 * and every embedding function checks `hasVectorColumns` first.
 */

export const EMBEDDING_DIMENSIONS = 1536;

export class VectorUnavailableError extends Error {
  constructor() {
    super("pgvector is not installed on this database (see decisions.md ADR-022).");
    this.name = "VectorUnavailableError";
  }
}

/** True when migration 0009 created the embedding columns (pgvector installed). */
export async function hasVectorColumns(tx: Transaction): Promise<boolean> {
  const res = await tx.execute<{ ok: boolean }>(sql`
    SELECT EXISTS (
      SELECT 1 FROM pg_attribute
      WHERE attrelid = to_regclass('public.kb_chunks') AND attname = 'embedding' AND NOT attisdropped
    ) AS ok`);
  return res.rows[0]?.ok === true;
}

async function requireVector(scope: Scope): Promise<void> {
  if (!(await hasVectorColumns(scope.tx))) throw new VectorUnavailableError();
}

function vectorLiteral(v: readonly number[]): string {
  if (v.length !== EMBEDDING_DIMENSIONS || !v.every(Number.isFinite)) {
    throw new TypeError(`embedding must be ${EMBEDDING_DIMENSIONS} finite numbers`);
  }
  return `[${v.join(",")}]`;
}

const docIn = (scope: Scope) => eq(kbDocuments.workspaceId, scope.ctx.workspaceId);
const chunkIn = (scope: Scope) => eq(kbChunks.workspaceId, scope.ctx.workspaceId);

/* ---------------------------------------------------------------------------- documents */

export async function insertKbDocument(
  scope: Scope,
  input: Pick<KbDocument, "kind" | "title" | "sourceRef" | "contentHash"> &
    Partial<Pick<KbDocument, "storageKey" | "clientOrganizationId">>,
): Promise<KbDocument> {
  const [row] = await scope.tx
    .insert(kbDocuments)
    .values({ workspaceId: scope.ctx.workspaceId, createdBy: scope.ctx.userId, ...input })
    .returning();
  if (!row) throw new Error("insert kb document returned no row");
  return row;
}

export async function getKbDocument(scope: Scope, id: string): Promise<KbDocument | null> {
  const [row] = await scope.tx
    .select()
    .from(kbDocuments)
    .where(and(docIn(scope), eq(kbDocuments.id, id)));
  return row ?? null;
}

export async function listKbDocuments(
  scope: Scope,
  opts: { kinds?: KbDocument["kind"][] } = {},
): Promise<KbDocument[]> {
  return scope.tx
    .select()
    .from(kbDocuments)
    .where(
      and(docIn(scope), opts.kinds?.length ? inArray(kbDocuments.kind, opts.kinds) : undefined),
    )
    .orderBy(desc(kbDocuments.createdAt));
}

export async function setKbDocumentStatus(
  scope: Scope,
  id: string,
  status: KbDocument["status"],
  errorCode: string | null = null,
): Promise<KbDocument | null> {
  const [row] = await scope.tx
    .update(kbDocuments)
    .set({ status, errorCode, updatedAt: new Date() })
    .where(and(docIn(scope), eq(kbDocuments.id, id)))
    .returning();
  return row ?? null;
}

/**
 * Delete a document with its chunks and embeddings (Req 9.5). Cached embeddings that no
 * remaining chunk in the workspace uses are purged too, so deleted text leaves nothing behind.
 */
export async function deleteKbDocument(scope: Scope, id: string): Promise<boolean> {
  const deleted = await scope.tx
    .delete(kbDocuments)
    .where(and(docIn(scope), eq(kbDocuments.id, id)))
    .returning({ id: kbDocuments.id });
  if (deleted.length === 0) return false;
  await scope.tx.execute(sql`
    DELETE FROM embedding_cache e
    WHERE e.workspace_id = ${scope.ctx.workspaceId}
      AND NOT EXISTS (
        SELECT 1 FROM kb_chunks c
        WHERE c.workspace_id = e.workspace_id AND c.content_hash = e.content_hash
      )`);
  return true;
}

/* ---------------------------------------------------------------------------- chunks */

export type ChunkInput = Pick<KbChunk, "ordinal" | "text" | "sourceLocation" | "contentHash">;

/** Replace a document's chunks (re-ingestion is idempotent). Embeddings are set separately. */
export async function replaceKbChunks(
  scope: Scope,
  documentId: string,
  chunks: ChunkInput[],
): Promise<{ id: string; ordinal: number; contentHash: string }[]> {
  await scope.tx.delete(kbChunks).where(and(chunkIn(scope), eq(kbChunks.documentId, documentId)));
  if (chunks.length === 0) return [];
  return scope.tx
    .insert(kbChunks)
    .values(chunks.map((c) => ({ workspaceId: scope.ctx.workspaceId, documentId, ...c })))
    .returning({ id: kbChunks.id, ordinal: kbChunks.ordinal, contentHash: kbChunks.contentHash });
}

/** Text of the given chunks in this workspace (grounding checks). Non-UUID IDs are simply unknown. */
export async function listKbChunkTexts(
  scope: Scope,
  ids: string[],
): Promise<{ id: string; text: string }[]> {
  const valid = ids.filter(isUuid);
  if (valid.length === 0) return [];
  return scope.tx
    .select({ id: kbChunks.id, text: kbChunks.text })
    .from(kbChunks)
    .where(and(chunkIn(scope), inArray(kbChunks.id, valid)));
}

export async function listKbChunks(scope: Scope, documentId: string): Promise<KbChunk[]> {
  return scope.tx
    .select()
    .from(kbChunks)
    .where(and(chunkIn(scope), eq(kbChunks.documentId, documentId)))
    .orderBy(asc(kbChunks.ordinal));
}

/** Set chunk embeddings in one statement. Unknown or other-workspace chunk IDs are ignored. */
export async function setChunkEmbeddings(
  scope: Scope,
  model: string,
  rows: { chunkId: string; embedding: readonly number[] }[],
): Promise<number> {
  if (rows.length === 0) return 0;
  await requireVector(scope);
  const json = JSON.stringify(rows.map((r) => ({ id: r.chunkId, e: vectorLiteral(r.embedding) })));
  const res = await scope.tx.execute(sql`
    UPDATE kb_chunks c SET embedding = v.e::vector, embedding_model = ${model}
    FROM jsonb_to_recordset(${json}::jsonb) AS v(id uuid, e text)
    WHERE c.id = v.id AND c.workspace_id = ${scope.ctx.workspaceId}`);
  return res.rowCount ?? 0;
}

/** Number of a document's chunks that have an embedding (ingestion checks, tests). */
export async function countEmbeddedChunks(scope: Scope, documentId: string): Promise<number> {
  await requireVector(scope);
  const res = await scope.tx.execute<{ n: number }>(sql`
    SELECT count(*)::int AS n FROM kb_chunks
    WHERE workspace_id = ${scope.ctx.workspaceId} AND document_id = ${documentId}
      AND embedding IS NOT NULL`);
  return res.rows[0]?.n ?? 0;
}

/* ---------------------------------------------------------------------------- embedding cache */

export async function getCachedEmbeddings(
  scope: Scope,
  model: string,
  contentHashes: string[],
): Promise<Map<string, number[]>> {
  const out = new Map<string, number[]>();
  if (contentHashes.length === 0) return out;
  await requireVector(scope);
  const res = await scope.tx.execute<{ content_hash: string; embedding: string }>(sql`
    SELECT content_hash, embedding::text AS embedding FROM embedding_cache
    WHERE workspace_id = ${scope.ctx.workspaceId} AND embedding_model = ${model}
      AND content_hash IN (SELECT jsonb_array_elements_text(${JSON.stringify(contentHashes)}::jsonb))`);
  for (const r of res.rows) out.set(r.content_hash, JSON.parse(r.embedding) as number[]);
  return out;
}

export async function putCachedEmbeddings(
  scope: Scope,
  model: string,
  entries: { contentHash: string; embedding: readonly number[] }[],
): Promise<void> {
  if (entries.length === 0) return;
  await requireVector(scope);
  const json = JSON.stringify(
    entries.map((e) => ({ h: e.contentHash, e: vectorLiteral(e.embedding) })),
  );
  await scope.tx.execute(sql`
    INSERT INTO embedding_cache (workspace_id, content_hash, embedding_model, embedding)
    SELECT ${scope.ctx.workspaceId}, v.h, ${model}, v.e::vector
    FROM jsonb_to_recordset(${json}::jsonb) AS v(h text, e text)
    ON CONFLICT DO NOTHING`);
}

/* ---------------------------------------------------------------------------- retrieval */

export type ChunkFilters = {
  kinds?: KbDocument["kind"][];
  documentIds?: string[];
  clientOrganizationId?: string | null;
};

export type ChunkHit = {
  chunkId: string;
  documentId: string;
  text: string;
  sourceLocation: Record<string, unknown>;
  /** Cosine distance (vector search) or ts_rank (text search); lower/higher is better respectively. */
  score: number;
};

function filterConditions(scope: Scope, f: ChunkFilters) {
  return and(
    chunkIn(scope),
    eq(kbDocuments.status, "ready"),
    f.kinds?.length ? inArray(kbDocuments.kind, f.kinds) : undefined,
    f.documentIds?.length ? inArray(kbChunks.documentId, f.documentIds) : undefined,
    f.clientOrganizationId
      ? eq(kbDocuments.clientOrganizationId, f.clientOrganizationId)
      : undefined,
  );
}

function hitQuery(scope: Scope, score: ReturnType<typeof sql<number>>) {
  return scope.tx
    .select({
      chunkId: kbChunks.id,
      documentId: kbChunks.documentId,
      text: kbChunks.text,
      sourceLocation: kbChunks.sourceLocation,
      score,
    })
    .from(kbChunks)
    .innerJoin(
      kbDocuments,
      and(
        eq(kbDocuments.workspaceId, kbChunks.workspaceId),
        eq(kbDocuments.id, kbChunks.documentId),
      ),
    );
}

/** Nearest chunks by cosine distance (HNSW index). Ready documents in this workspace only. */
export async function searchChunksByVector(
  scope: Scope,
  embedding: readonly number[],
  opts: ChunkFilters & { limit: number },
): Promise<ChunkHit[]> {
  await requireVector(scope);
  const distance = sql<number>`(${sql.raw('"kb_chunks"."embedding"')} <=> ${vectorLiteral(embedding)}::vector)::float8`;
  return hitQuery(scope, distance)
    .where(
      and(filterConditions(scope, opts), sql`${sql.raw('"kb_chunks"."embedding"')} IS NOT NULL`),
    )
    .orderBy(distance)
    .limit(opts.limit);
}

/** Full-text matches ranked by ts_rank (`websearch_to_tsquery`, English). */
export async function searchChunksByText(
  scope: Scope,
  query: string,
  opts: ChunkFilters & { limit: number },
): Promise<ChunkHit[]> {
  const q = sql`websearch_to_tsquery('english'::regconfig, ${query})`;
  const rank = sql<number>`ts_rank(${kbChunks.tsv}, ${q})::float8`;
  return hitQuery(scope, rank)
    .where(and(filterConditions(scope, opts), sql`${kbChunks.tsv} @@ ${q}`))
    .orderBy(desc(rank), asc(kbChunks.id))
    .limit(opts.limit);
}

/* --------------------------------------------------------------- the workspace question bank */
// Spec 03 task 3.3: one written question bank per workspace (a `question_bank` document whose
// chunks are the questions, one each). Questions keep their chunk ID when edited, so their
// expected key points (`question_bank_answers.chunk_ref`) stay attached. Structure after
// Moodle's question bank (questions with their expected answers, edited in place).

export const QUESTION_BANK_SOURCE = "manual:question-bank";

/** The workspace's written question bank, or null before the first question. */
export async function getQuestionBankDocument(scope: Scope): Promise<KbDocument | null> {
  const [row] = await scope.tx
    .select()
    .from(kbDocuments)
    .where(
      and(
        docIn(scope),
        eq(kbDocuments.kind, "question_bank"),
        eq(kbDocuments.sourceRef, QUESTION_BANK_SOURCE),
      ),
    )
    .orderBy(asc(kbDocuments.createdAt))
    .limit(1);
  return row ?? null;
}

const textHash = (text: string) => createHash("sha256").update(text).digest("hex");

/** Add one question at the end of a document. */
export async function insertKbChunk(
  scope: Scope,
  documentId: string,
  text: string,
): Promise<KbChunk> {
  const [last] = await scope.tx
    .select({ ordinal: kbChunks.ordinal })
    .from(kbChunks)
    .where(and(chunkIn(scope), eq(kbChunks.documentId, documentId)))
    .orderBy(desc(kbChunks.ordinal))
    .limit(1);
  const [row] = await scope.tx
    .insert(kbChunks)
    .values({
      workspaceId: scope.ctx.workspaceId,
      documentId,
      ordinal: (last?.ordinal ?? -1) + 1,
      text,
      sourceLocation: {},
      contentHash: textHash(text),
    })
    .returning();
  return row!;
}

/** Change one question's text in place (its embedding, if any, is cleared). */
export async function updateKbChunkText(
  scope: Scope,
  documentId: string,
  chunkId: string,
  text: string,
): Promise<KbChunk | null> {
  if (!isUuid(chunkId)) return null;
  const [row] = await scope.tx
    .update(kbChunks)
    .set({ text, contentHash: textHash(text), embeddingModel: null })
    .where(and(chunkIn(scope), eq(kbChunks.documentId, documentId), eq(kbChunks.id, chunkId)))
    .returning();
  if (row && (await hasVectorColumns(scope.tx)))
    await scope.tx.execute(sql`UPDATE kb_chunks SET embedding = NULL WHERE id = ${row.id}`);
  return row ?? null;
}

export async function deleteKbChunk(
  scope: Scope,
  documentId: string,
  chunkId: string,
): Promise<boolean> {
  if (!isUuid(chunkId)) return false;
  const rows = await scope.tx
    .delete(kbChunks)
    .where(and(chunkIn(scope), eq(kbChunks.documentId, documentId), eq(kbChunks.id, chunkId)))
    .returning({ id: kbChunks.id });
  return rows.length > 0;
}
