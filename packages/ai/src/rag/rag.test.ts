import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { chunkText } from "./chunk";
import { reciprocalRankFusion } from "./rrf";

const para = (n: number, word = "word") =>
  Array.from({ length: n }, (_, i) => `${word}${i}`).join(" ") + ".";

describe("chunkText (Req 9.2)", () => {
  it("keeps short documents whole", () => {
    const [c, ...rest] = chunkText("Hello world. Short guide.");
    expect(rest).toEqual([]);
    expect(c).toEqual({
      ordinal: 0,
      text: "Hello world. Short guide.",
      location: { charStart: 0, charEnd: 25 },
    });
  });

  it("splits at paragraphs, overlaps neighbours and records headings and pages", () => {
    const doc = `# Interviewing\n\n${para(60, "a")}\n\n${para(60, "b")}\n\n## Scoring\n\n${para(60, "c")}\f${para(60, "d")}`;
    // Heading and page are those in force where the chunk starts.
    const chunks = chunkText(doc, { maxChars: 400, overlapChars: 100 });
    expect(chunks.length).toBeGreaterThan(2);
    for (const c of chunks) {
      expect(c.text).toBe(doc.slice(c.location.charStart, c.location.charEnd));
      expect(c.text.length).toBeLessThanOrEqual(400);
    }
    expect(chunks[0]!.location.heading).toBe("Interviewing");
    expect(chunks.some((c) => c.location.heading === "Scoring")).toBe(true);
    expect(chunks.at(-1)!.location.page).toBe(2);
    // At least one pair of neighbours overlaps.
    expect(
      chunks.some((c, i) => i > 0 && c.location.charStart < chunks[i - 1]!.location.charEnd),
    ).toBe(true);
  });

  it("splits a paragraph longer than the window at sentence or word boundaries", () => {
    const long = Array.from(
      { length: 40 },
      (_, i) => `Sentence number ${i} explains one idea.`,
    ).join(" ");
    const chunks = chunkText(long, { maxChars: 300, overlapChars: 40 });
    expect(chunks.length).toBeGreaterThan(4);
    for (const c of chunks.slice(0, -1)) expect(c.text.endsWith(".")).toBe(true);
  });

  it("never returns the same chunk twice when windows differ only in whitespace", () => {
    // Found by the property below in CI (seed 337236993): two overlapping windows trimmed to the
    // same "# Heading", so the chunk was returned twice.
    const text = "     \n\n# Heading\n\n    \n\n";
    const chunks = chunkText(text, { maxChars: 23, overlapChars: 11 });
    expect(chunks.map((c) => [c.location.charStart, c.location.charEnd])).toEqual([[7, 16]]);
  });
  it("rejects bad options", () => {
    expect(() => chunkText("x", { maxChars: 5 })).toThrow(RangeError);
    expect(() => chunkText("x", { maxChars: 100, overlapChars: 60 })).toThrow(RangeError);
  });

  /**
   * Property (hackathon.md "RAG chunker"): chunks re-join to the source and stay within size.
   * Each chunk is an exact slice, every non-space character is in some chunk, chunks are ordered,
   * none is empty or longer than maxChars.
   */
  it("property: chunks re-join to the source and stay within size limits", () => {
    const piece = fc.oneof(
      fc.stringMatching(/^[a-z]{1,12}$/),
      fc.constantFrom(" ", "  ", ". ", "\n", "\n\n", "\n\n# Heading\n\n", "\f", "!", "\t"),
      fc.string({ maxLength: 30 }),
    );
    fc.assert(
      fc.property(
        fc.array(piece, { maxLength: 300 }).map((ps) => ps.join("")),
        fc.integer({ min: 20, max: 400 }),
        fc.double({ min: 0, max: 0.49, noNaN: true }),
        (text, maxChars, overlapFrac) => {
          const overlapChars = Math.min(
            Math.floor(maxChars * overlapFrac),
            Math.ceil(maxChars / 2) - 1,
          );
          const chunks = chunkText(text, { maxChars, overlapChars });
          const covered = new Uint8Array(text.length);
          let prevStart = -1;
          for (const [i, c] of chunks.entries()) {
            const { charStart, charEnd } = c.location;
            if (c.ordinal !== i) return false;
            if (c.text !== text.slice(charStart, charEnd)) return false;
            if (c.text.length === 0 || c.text.length > maxChars) return false;
            if (charStart <= prevStart) return false;
            prevStart = charStart;
            covered.fill(1, charStart, charEnd);
          }
          for (let p = 0; p < text.length; p++)
            if (!/\s/.test(text[p]!) && !covered[p]) return false;
          return true;
        },
      ),
      { numRuns: 500 },
    );
  });
});

describe("reciprocalRankFusion (Req 9.3)", () => {
  it("rewards items ranked well in both lists", () => {
    const vec = ["a", "b", "c"];
    const fts = ["c", "a", "d"];
    const fused = reciprocalRankFusion([vec, fts], (x) => x).map((f) => f.item);
    expect(fused.slice(0, 2)).toEqual(["a", "c"]);
    expect(fused).toHaveLength(4);
    const scores = reciprocalRankFusion([vec, fts], (x) => x);
    expect(scores[0]!.score).toBeCloseTo(1 / 61 + 1 / 62, 12);
  });

  it("keeps first-appearance order on ties", () => {
    expect(reciprocalRankFusion([["x"], ["y"]], (s) => s).map((f) => f.item)).toEqual(["x", "y"]);
  });
});
