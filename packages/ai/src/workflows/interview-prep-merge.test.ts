import fc from "fast-check";
import type { PlanItemOrigin, PlanMode, SourceRef } from "@ii/validation";
import { describe, expect, it } from "vitest";
import { normalise } from "../safety/blocklist";
import {
  MAX_PER_TARGET,
  mergePlanItems,
  type MergeExistingItem,
  type MergeIncomingItem,
} from "./interview-prep-merge";

const REQ = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;
const reqSource = (n: number): SourceRef => ({ kind: "requirement", requirementId: REQ(n) });

let seq = 0;
function existing(over: Partial<MergeExistingItem> & { question?: string } = {}) {
  const question = over.question ?? `Existing question ${++seq}`;
  const target = over.targetId ?? REQ(900 + seq);
  return {
    id: `item-${++seq}`,
    origin: "ai" as PlanItemOrigin,
    pinned: false,
    editedAt: null,
    deletedAt: null,
    normalisedText: normalise(question),
    targetId: target,
    sources: [{ kind: "requirement", requirementId: target }] as SourceRef[],
    ...over,
  } satisfies MergeExistingItem;
}

function incoming(question: string, target: number, mustHave = false): MergeIncomingItem {
  return { question, targetId: REQ(target), sources: [reqSource(target)], mustHave };
}

describe("mergePlanItems (spec 05 merge rule, D6)", () => {
  it("in `more` mode keeps every existing item and fills up to the question count", () => {
    const items = [existing(), existing({ origin: "human" }), existing({ deletedAt: new Date() })];
    const res = mergePlanItems(
      items,
      [incoming("A", 1), incoming("B", 2), incoming("C", 3), incoming("D", 4)],
      { mode: "more", questionCount: 5 },
    );
    expect(res.keep).toEqual(items.map((i) => i.id));
    expect(res.retire).toEqual([]);
    expect(res.add.map((a) => a.question)).toEqual(["A", "B", "C"]); // 2 live + 3 = 5
    expect(res.overLimit).toBe(1);
    expect(res.liveCount).toBe(5);
  });

  it("`regenerate` (and `generate`) replace only AI items nobody pinned or edited", () => {
    const plain = existing();
    const pinned = existing({ pinned: true });
    const edited = existing({ editedAt: "2026-11-20T09:00:00Z" });
    const human = existing({ origin: "human" });
    const template = existing({ origin: "template" });
    const seed = existing({ origin: "seed" });
    const deletedAi = existing({ deletedAt: new Date() });
    const all = [plain, pinned, edited, human, template, seed, deletedAi];
    for (const mode of ["regenerate", "generate"] as const) {
      const res = mergePlanItems(all, [incoming("Fresh", 1)], { mode, questionCount: 8 });
      expect(res.retire).toEqual([plain.id]);
      expect(res.keep).toEqual(all.filter((i) => i !== plain).map((i) => i.id));
      expect(res.liveCount).toBe(6); // 5 protected live + 1 new
    }
  });

  it("keeps a replaceable AI item, with its ID, when the new run proposes the same text", () => {
    const same = existing({ question: "How do you design the schema?" });
    const other = existing({ question: "Tell me about on-call." });
    for (const mode of ["regenerate", "generate"] as const) {
      const res = mergePlanItems(
        [same, other],
        [incoming("How do you   design the schema?", 1), incoming("Fresh one", 2)],
        { mode, questionCount: 8 },
      );
      expect(res.keep).toEqual([same.id]);
      expect(res.retire).toEqual([other.id]);
      expect(res.add.map((a) => a.question)).toEqual(["Fresh one"]);
      expect(res.duplicates).toBe(1);
      expect(res.liveCount).toBe(2);
    }
  });

  it("never repeats a normalised text, deleted items included (Req 7.6, 8.2)", () => {
    const gone = existing({ question: "How do you test it?", deletedAt: new Date() });
    const res = mergePlanItems(
      [gone],
      [
        incoming("  how do YOU   test it? ", 1),
        incoming("Why Postgres?", 2),
        incoming("why postgres?", 3),
      ],
      { mode: "more", questionCount: 10 },
    );
    expect(res.add.map((a) => a.normalisedText)).toEqual(["why postgres?"]);
    expect(res.duplicates).toBe(2);
  });

  it(`allows at most ${MAX_PER_TARGET} live questions per target and first source`, () => {
    const live = existing({ targetId: REQ(7) });
    const res = mergePlanItems(
      [live],
      [
        incoming("Another angle on seven", 7),
        incoming("A third angle on seven", 7),
        incoming("A fourth angle on seven", 7),
        incoming("Something on eight", 8),
      ],
      { mode: "more", questionCount: 10 },
    );
    // One live + two new reach the cap of three for requirement 7; the fourth is a repeat.
    expect(res.add.map((a) => a.question)).toEqual([
      "Another angle on seven",
      "A third angle on seven",
      "Something on eight",
    ]);
    expect(res.duplicates).toBe(1);
    // A different first source on the same target is a different question.
    const other = mergePlanItems(
      [live],
      [
        {
          question: "From the CV",
          targetId: REQ(7),
          sources: [{ kind: "cv", factId: "f_abcdefgh", quote: "Led it" }, reqSource(7)],
        },
      ],
      { mode: "more", questionCount: 10 },
    );
    expect(other.add).toHaveLength(1);
  });

  it("compares against the items that stay live, so regenerate can re-cover a target", () => {
    const old = existing({ targetId: REQ(5) });
    const res = mergePlanItems([old], [incoming("A new question on five", 5)], {
      mode: "regenerate",
      questionCount: 8,
    });
    expect(res.retire).toEqual([old.id]);
    expect(res.add).toHaveLength(1);
  });

  it("puts must-have targets first, otherwise keeps the incoming order", () => {
    const res = mergePlanItems(
      [],
      [
        incoming("nice 1", 1),
        incoming("must 2", 2, true),
        incoming("nice 3", 3),
        incoming("must 4", 4, true),
      ],
      { mode: "generate", questionCount: 3 },
    );
    expect(res.add.map((a) => a.question)).toEqual(["must 2", "must 4", "nice 1"]);
  });

  it("never goes above 20 live questions, whatever the count asks for", () => {
    const live = Array.from({ length: 18 }, () => existing({ origin: "human" }));
    const many = Array.from({ length: 10 }, (_, n) => incoming(`New ${n}`, 100 + n));
    const res = mergePlanItems(live, many, { mode: "more", questionCount: 40 });
    expect(res.add).toHaveLength(2);
    expect(res.liveCount).toBe(20);
    const full = mergePlanItems(
      Array.from({ length: 20 }, () => existing({ origin: "human" })),
      many,
      { mode: "more", questionCount: 20 },
    );
    expect(full.add).toEqual([]);
    expect(full.overLimit).toBe(10);
  });

  it("doesn't change the items it is given", () => {
    const items = [existing({ pinned: true }), existing()];
    const before = structuredClone(items);
    const inc = [incoming("A", 1)];
    const incBefore = structuredClone(inc);
    mergePlanItems(items, inc, { mode: "regenerate", questionCount: 8 });
    expect(items).toEqual(before);
    expect(inc).toEqual(incBefore);
  });
});

describe("mergePlanItems properties (fast-check, Req 14.3)", () => {
  const texts = [
    "How?",
    "Why?",
    "What changed?",
    "how?",
    "Tell me more.",
    "WHY?",
    "Walk me through it.",
  ];
  const origin = fc.constantFrom<PlanItemOrigin>("ai", "human", "template", "seed");
  const existingArb = fc.array(
    fc.record({
      origin,
      pinned: fc.boolean(),
      edited: fc.boolean(),
      deleted: fc.boolean(),
      text: fc.constantFrom(...texts),
      target: fc.integer({ min: 1, max: 6 }),
    }),
    { maxLength: 24 },
  );
  const incomingArb = fc.array(
    fc.record({
      text: fc.oneof(fc.constantFrom(...texts), fc.string({ maxLength: 12 })),
      target: fc.integer({ min: 1, max: 10 }),
      mustHave: fc.boolean(),
    }),
    { maxLength: 25 },
  );

  it("never removes or changes pinned, edited, human or template items, caps at 20 and never repeats a text", () => {
    fc.assert(
      fc.property(
        existingArb,
        incomingArb,
        fc.constantFrom<PlanMode>("generate", "more", "regenerate"),
        fc.integer({ min: 3, max: 20 }),
        (rawExisting, rawIncoming, mode, questionCount) => {
          const items: MergeExistingItem[] = rawExisting.map((e, i) => ({
            id: `e${i}`,
            origin: e.origin,
            pinned: e.pinned,
            editedAt: e.edited ? "2026-11-20T09:00:00Z" : null,
            deletedAt: e.deleted ? "2026-11-20T09:00:00Z" : null,
            normalisedText: normalise(e.text),
            targetId: REQ(e.target),
            sources: [reqSource(e.target)],
          }));
          const before = structuredClone(items);
          const inc = rawIncoming.map((r) => incoming(r.text, r.target, r.mustHave));
          const res = mergePlanItems(items, inc, { mode, questionCount });

          expect(items).toEqual(before); // nothing changed in place
          const protectedIds = items
            .filter(
              (i) => i.pinned || i.editedAt !== null || i.origin !== "ai" || i.deletedAt !== null,
            )
            .map((i) => i.id);
          for (const id of protectedIds) {
            expect(res.keep).toContain(id);
            expect(res.retire).not.toContain(id);
          }
          if (mode === "more") expect(res.retire).toEqual([]);
          expect(new Set([...res.keep, ...res.retire]).size).toBe(items.length);

          const liveKept = items.filter((i) => res.keep.includes(i.id) && i.deletedAt === null);
          if (liveKept.length <= 20) expect(res.liveCount).toBeLessThanOrEqual(20);
          expect(res.add.length).toBeLessThanOrEqual(
            Math.max(0, Math.min(questionCount, 20) - liveKept.length),
          );

          const existingTexts = new Set(items.map((i) => i.normalisedText));
          const added = res.add.map((a) => a.normalisedText);
          expect(new Set(added).size).toBe(added.length);
          for (const t of added) {
            expect(existingTexts.has(t)).toBe(false);
            expect(t).not.toBe("");
          }
        },
      ),
      { numRuns: 500 },
    );
  });
});
