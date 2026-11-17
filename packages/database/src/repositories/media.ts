import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Scope } from "../context";
import { mediaAssets, mediaChunks, type MediaAsset, type MediaChunk } from "../schema";

/**
 * Recordings (spec 06 Req 11): one asset per session and channel, uploaded as chunks straight to
 * storage. The storage key is never returned to a client.
 */

const wA = (scope: Scope) => eq(mediaAssets.workspaceId, scope.ctx.workspaceId);

export async function ensureMediaAsset(
  scope: Scope,
  sessionId: string,
  channel: "mic" | "system",
  storageKey: string,
): Promise<MediaAsset> {
  await scope.tx
    .insert(mediaAssets)
    .values({ workspaceId: scope.ctx.workspaceId, sessionId, channel, storageKey })
    .onConflictDoNothing({ target: [mediaAssets.sessionId, mediaAssets.channel] });
  const [row] = await scope.tx
    .select()
    .from(mediaAssets)
    .where(and(wA(scope), eq(mediaAssets.sessionId, sessionId), eq(mediaAssets.channel, channel)));
  return row!;
}

export async function getMediaAsset(scope: Scope, id: string): Promise<MediaAsset | null> {
  const [row] = await scope.tx
    .select()
    .from(mediaAssets)
    .where(and(wA(scope), eq(mediaAssets.id, id)));
  return row ?? null;
}

export async function listMediaAssets(scope: Scope, sessionId: string): Promise<MediaAsset[]> {
  return scope.tx
    .select()
    .from(mediaAssets)
    .where(and(wA(scope), eq(mediaAssets.sessionId, sessionId)))
    .orderBy(asc(mediaAssets.channel));
}

/**
 * Record chunk descriptors. Returns per index: `upload` (sign a URL; also for a known chunk with
 * the same hash that isn't verified yet), `stored` (same hash, verified) or `conflict` (another
 * hash or size for the same index: CHUNK_CONFLICT).
 */
export async function recordChunks(
  scope: Scope,
  assetId: string,
  chunks: { idx: number; sizeBytes: number; sha256: string }[],
): Promise<{ idx: number; state: "upload" | "stored" | "conflict" }[]> {
  if (chunks.length === 0) return [];
  await scope.tx
    .insert(mediaChunks)
    .values(
      chunks.map((c) => ({ ...c, workspaceId: scope.ctx.workspaceId, mediaAssetId: assetId })),
    )
    .onConflictDoNothing({ target: [mediaChunks.mediaAssetId, mediaChunks.idx] });
  const rows = await listChunks(scope, assetId);
  const byIdx = new Map(rows.map((r) => [r.idx, r]));
  return chunks.map((c) => {
    const r = byIdx.get(c.idx)!;
    if (r.sha256 !== c.sha256 || r.sizeBytes !== c.sizeBytes)
      return { idx: c.idx, state: "conflict" };
    return { idx: c.idx, state: r.verifiedAt ? "stored" : "upload" };
  });
}

export async function listChunks(scope: Scope, assetId: string): Promise<MediaChunk[]> {
  return scope.tx
    .select()
    .from(mediaChunks)
    .where(
      and(
        eq(mediaChunks.workspaceId, scope.ctx.workspaceId),
        eq(mediaChunks.mediaAssetId, assetId),
      ),
    )
    .orderBy(asc(mediaChunks.idx));
}

export async function markChunkVerified(scope: Scope, assetId: string, idx: number): Promise<void> {
  await scope.tx
    .update(mediaChunks)
    .set({ verifiedAt: new Date() })
    .where(
      and(
        eq(mediaChunks.workspaceId, scope.ctx.workspaceId),
        eq(mediaChunks.mediaAssetId, assetId),
        eq(mediaChunks.idx, idx),
        isNull(mediaChunks.verifiedAt),
      ),
    );
}

export async function updateMediaAsset(
  scope: Scope,
  id: string,
  set: Partial<
    Pick<
      MediaAsset,
      | "chunkCount"
      | "sizeBytes"
      | "durationMs"
      | "manifestSha256"
      | "uploadStatus"
      | "failureCode"
      | "deletedAt"
      | "deleteReason"
    >
  > & { bumpAttempts?: boolean },
): Promise<MediaAsset | null> {
  const { bumpAttempts, ...values } = set;
  const [row] = await scope.tx
    .update(mediaAssets)
    .set({
      ...values,
      updatedAt: new Date(),
      ...(bumpAttempts ? { finalizeAttempts: sql`${mediaAssets.finalizeAttempts} + 1` } : {}),
    })
    .where(and(wA(scope), eq(mediaAssets.id, id)))
    .returning();
  return row ?? null;
}
