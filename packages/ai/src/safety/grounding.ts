import type { Scope } from "@ii/database";
import { listKbChunkTexts } from "@ii/database";
import { normalise } from "./blocklist";

/**
 * Grounding validators (spec 02 Req 8.4, safety-and-privacy.md "Untrusted input"): every cited
 * ID must exist in the workspace, and every quote must appear in its source text (whitespace,
 * case, quotes and dashes normalised). Problems name the citation index and kind, never content.
 */

export type CitationKind = "cv" | "transcript" | "chunk";
export type Citation = { kind: CitationKind; id: string; quote?: string };

/** Resolves IDs of one kind to the texts a quote may match (an ID can have several, e.g. a fact's text and its CV span). */
export type SourceLookup = (ids: string[]) => Promise<Map<string, string[]>>;
export type GroundingSources = Partial<Record<CitationKind, SourceLookup>>;

export type GroundingProblem = {
  index: number;
  kind: CitationKind;
  problem: "unknown_id" | "quote_mismatch" | "no_source";
};

const MIN_QUOTE = 3;

/** True when `quote` appears in `source` after normalisation (Req 8.4). */
export function quoteMatches(quote: string, source: string): boolean {
  const q = normalise(quote)
    .replace(/^["']|["']$/g, "")
    .replace(/(?:\.\.\.|…)$/u, "")
    .trim();
  if (q.length < MIN_QUOTE) return false;
  return normalise(source).includes(q);
}

export async function checkGrounding(
  citations: readonly Citation[],
  sources: GroundingSources,
): Promise<GroundingProblem[]> {
  const problems: GroundingProblem[] = [];
  const byKind = new Map<CitationKind, string[]>();
  citations.forEach((c) => byKind.set(c.kind, [...(byKind.get(c.kind) ?? []), c.id]));
  const texts = new Map<CitationKind, Map<string, string[]>>();
  for (const [kind, ids] of byKind) {
    const lookup = sources[kind];
    if (lookup) texts.set(kind, await lookup([...new Set(ids)]));
  }
  citations.forEach((c, index) => {
    const found = texts.get(c.kind);
    if (!found) return problems.push({ index, kind: c.kind, problem: "no_source" });
    const candidates = found.get(c.id);
    if (!candidates) return problems.push({ index, kind: c.kind, problem: "unknown_id" });
    if (c.quote !== undefined && !candidates.some((t) => quoteMatches(c.quote!, t))) {
      problems.push({ index, kind: c.kind, problem: "quote_mismatch" });
    }
  });
  return problems;
}

/** CV facts from an already-loaded profile: a fact matches its own text or its CV span's quote. */
export function profileFactLookup(profile: unknown): SourceLookup {
  const facts = new Map<string, string[]>();
  const visit = (v: unknown): void => {
    if (Array.isArray(v)) return v.forEach(visit);
    if (!v || typeof v !== "object") return;
    const o = v as { id?: unknown; text?: unknown; source?: { quote?: unknown } };
    if (typeof o.id === "string" && /^f_/.test(o.id) && typeof o.text === "string") {
      facts.set(o.id, [o.text, ...(typeof o.source?.quote === "string" ? [o.source.quote] : [])]);
    }
    Object.values(v).forEach(visit);
  };
  visit(profile);
  return async (ids) =>
    new Map(ids.flatMap((id) => (facts.has(id) ? [[id, facts.get(id)!] as const] : [])));
}

/** Knowledge-base chunks, read through the workspace scope (RLS applies). */
export function kbChunkLookup(
  withScope: <T>(fn: (s: Scope) => Promise<T>) => Promise<T>,
): SourceLookup {
  return (ids) =>
    withScope(async (s) => new Map((await listKbChunkTexts(s, ids)).map((c) => [c.id, [c.text]])));
}
