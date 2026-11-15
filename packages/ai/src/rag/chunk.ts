/**
 * Chunker for RAG (spec 02 Req 9.2, design.md "RAG"): windows of about 800 tokens with about
 * 15% overlap, split at headings and paragraphs first, then sentences, then spaces. Every chunk is
 * an exact slice of the source (`text === source.slice(charStart, charEnd)`), so a citation can
 * point back into the document, and together the chunks cover every non-space character.
 */

export type ChunkLocation = { charStart: number; charEnd: number; heading?: string; page?: number };
export type TextChunk = { ordinal: number; text: string; location: ChunkLocation };

export type ChunkOptions = {
  /** Maximum characters per chunk. Default 3,200 (≈ 800 tokens at 4 characters per token). */
  maxChars?: number;
  /** Target overlap between neighbouring chunks. Default 15% of maxChars. */
  overlapChars?: number;
};

type Range = { start: number; end: number };

const HEADING = /^#{1,6}[ \t]+(.+?)[ \t#]*$/gm;

/** Break [start, end) at the last good boundary at or before `limit` (paragraph > sentence > space). */
function cutPoint(text: string, start: number, limit: number): number {
  const window = text.slice(start, limit);
  const min = Math.floor(window.length / 2); // don't make tiny pieces
  const patterns = [/\n[ \t]*\n/g, /[.!?…][)"'\]]*\s+/g, /\s+/g];
  for (const re of patterns) {
    let best = -1;
    for (const m of window.matchAll(re)) {
      const at = m.index + m[0].length;
      if (at >= min && at <= window.length) best = at;
    }
    if (best > 0) return start + best;
  }
  return limit; // no boundary: hard cut
}

/** Contiguous ranges covering the text, each ≤ maxChars, starting a new range at each heading. */
function units(text: string, maxChars: number): Range[] {
  const starts = new Set<number>([0]);
  for (const m of text.matchAll(/\n[ \t]*\n/g)) starts.add(m.index + m[0].length);
  for (const m of text.matchAll(HEADING)) starts.add(m.index);
  const sorted = [...starts].filter((s) => s < text.length).sort((a, b) => a - b);
  const out: Range[] = [];
  sorted.forEach((s, i) => {
    const end = sorted[i + 1] ?? text.length;
    let at = s;
    while (end - at > maxChars) {
      const cut = cutPoint(text, at, at + maxChars);
      out.push({ start: at, end: cut });
      at = cut;
    }
    if (end > at) out.push({ start: at, end });
  });
  return out;
}

function trimRange(text: string, r: Range): Range | null {
  let { start, end } = r;
  while (start < end && /\s/.test(text[start]!)) start++;
  while (end > start && /\s/.test(text[end - 1]!)) end--;
  return end > start ? { start, end } : null;
}

export function chunkText(text: string, opts: ChunkOptions = {}): TextChunk[] {
  const maxChars = opts.maxChars ?? 3_200;
  const overlapChars = opts.overlapChars ?? Math.floor(maxChars * 0.15);
  if (!Number.isInteger(maxChars) || maxChars < 20)
    throw new RangeError("maxChars must be an integer ≥ 20");
  if (!Number.isInteger(overlapChars) || overlapChars < 0 || overlapChars >= maxChars / 2) {
    throw new RangeError("overlapChars must be an integer in [0, maxChars / 2)");
  }
  const us = units(text, maxChars);
  const headings = [...text.matchAll(HEADING)].map((m) => ({ at: m.index, title: m[1]!.trim() }));
  const hasPages = text.includes("\f");

  const ranges: Range[] = [];
  let i = 0;
  while (i < us.length) {
    let j = i;
    while (j + 1 < us.length && us[j + 1]!.end - us[i]!.start <= maxChars) j++;
    ranges.push({ start: us[i]!.start, end: us[j]!.end });
    if (j + 1 >= us.length) break;
    // Overlap: start the next window at the earliest unit in this one whose tail fits the overlap,
    // if the window starting there still reaches past this one.
    let next = j + 1;
    for (let k = i + 1; k <= j; k++) {
      if (us[j]!.end - us[k]!.start <= overlapChars && us[j + 1]!.end - us[k]!.start <= maxChars) {
        next = k;
        break;
      }
    }
    i = next;
  }

  // Trimming can make neighbouring windows identical, or make one start where the previous one
  // did (windows that differ only in whitespace). Keep each chunk adding new text, with strictly
  // increasing starts: drop a window with nothing past the previous chunk's end, and let a window
  // that starts at the same place but reaches further replace the previous one.
  const kept: Range[] = [];
  for (const r of ranges) {
    const t = trimRange(text, r);
    if (!t) continue;
    const prev = kept.at(-1);
    if (prev && t.end <= prev.end) continue;
    if (prev && t.start <= prev.start) kept.pop();
    kept.push(t);
  }

  const chunks: TextChunk[] = [];
  for (const t of kept) {
    const heading = headings.filter((h) => h.at <= t.start).at(-1)?.title;
    const page = hasPages ? 1 + (text.slice(0, t.start).match(/\f/g)?.length ?? 0) : undefined;
    chunks.push({
      ordinal: chunks.length,
      text: text.slice(t.start, t.end),
      location: {
        charStart: t.start,
        charEnd: t.end,
        ...(heading ? { heading } : {}),
        ...(page ? { page } : {}),
      },
    });
  }
  return chunks;
}
