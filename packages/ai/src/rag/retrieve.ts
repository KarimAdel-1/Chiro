import {
  searchChunksByText,
  searchChunksByVector,
  withWorkspace,
  type ChunkFilters,
  type Database,
  type WorkspaceContext,
} from "@ii/database";
import type { AiGateway, CallContext } from "../gateway/gateway";
import { reciprocalRankFusion } from "./rrf";

/**
 * Hybrid retrieval (spec 02 Req 9.3–9.4, design.md "RAG"): top-k by cosine similarity and top-k
 * by full-text rank, merged with reciprocal-rank fusion (k = 60). Filters are applied inside both
 * queries; both run through withWorkspace(), so RLS keeps other workspaces' chunks out. Results
 * carry chunk and document IDs plus source locations for citation.
 */

export type RetrievedChunk = {
  chunkId: string;
  documentId: string;
  text: string;
  sourceLocation: Record<string, unknown>;
  /** The RRF score (higher is better). */
  score: number;
};

export async function retrieveChunks(
  deps: { db: Database; gateway: AiGateway },
  workspace: WorkspaceContext,
  query: string,
  call: Omit<CallContext, "workspace" | "prompt">,
  opts: ChunkFilters & { k?: number } = {},
): Promise<RetrievedChunk[]> {
  const k = Math.min(Math.max(opts.k ?? 8, 1), 50);
  const trimmed = query.trim();
  if (!trimmed) return [];
  const [embedding] = await deps.gateway.embed({ ...call, workspace, prompt: null }, [trimmed]);
  const filters: ChunkFilters = {
    kinds: opts.kinds,
    documentIds: opts.documentIds,
    clientOrganizationId: opts.clientOrganizationId,
  };
  const [byVector, byText] = await withWorkspace(deps.db, workspace, async (s) => [
    await searchChunksByVector(s, embedding!, { ...filters, limit: k }),
    await searchChunksByText(s, trimmed, { ...filters, limit: k }),
  ]);
  return reciprocalRankFusion([byVector, byText], (h) => h.chunkId)
    .slice(0, k)
    .map(({ item, score }) => ({
      chunkId: item.chunkId,
      documentId: item.documentId,
      text: item.text,
      sourceLocation: item.sourceLocation,
      score,
    }));
}
