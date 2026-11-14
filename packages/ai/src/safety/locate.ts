/**
 * Find where a model's quote sits in the source text (spec 04 Req 5.3, 8.5). Models quote well
 * but count characters badly, so agents return quotes and code computes the span. Matching
 * ignores case and runs of whitespace, and treats straight/curly quotes and the dash family as
 * equal. The returned `quote` is the exact source slice, so `source.slice(start, end) === quote`.
 */

const MIN_CHARS = 3;
const MAX_TOKENS = 200;

function charClass(ch: string): string {
  if (/['\u2018\u2019\u02BC`]/.test(ch)) return "['\u2018\u2019\u02BC`]";
  if (/["\u201C\u201D]/.test(ch)) return '["\u201C\u201D]';
  if (/[-\u2010-\u2015\u2212]/.test(ch)) return "[-\u2010-\u2015\u2212]";
  return ch.replace(/[.*+?^${}()|[\]\\/]/g, "\\$&");
}

export type Located = { start: number; end: number; quote: string };

/** The first match at or after `from`, or null. Quotes shorter than 3 characters never match. */
export function locateQuote(source: string, quote: string, from = 0): Located | null {
  const trimmed = quote
    .trim()
    .replace(/^["']+|["']+$/g, "")
    .replace(/(?:\.\.\.|…)$/u, "")
    .trim();
  if (trimmed.length < MIN_CHARS) return null;
  const tokens = trimmed.normalize("NFC").split(/\s+/).slice(0, MAX_TOKENS);
  const pattern = tokens.map((t) => [...t].map(charClass).join("")).join("\\s+");
  const re = new RegExp(pattern, "giu");
  re.lastIndex = Math.max(0, from);
  const m = re.exec(source);
  if (!m) return null;
  return { start: m.index, end: m.index + m[0].length, quote: m[0] };
}
