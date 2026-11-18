import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  computeScore,
  knockOutFlags,
  RATING_LEVELS,
  SCORE_FORMULA_VERSION,
  type RatingLevel,
  type ScoreRating,
} from "./scoring";

/** Spec 03 task 1.2: the score formula (agents.md §3, Req 6). */

const r = (id: string, level: RatingLevel | null, weight = 1): ScoreRating => ({
  id,
  level,
  weight,
});
const score = (ratings: ScoreRating[], coverageThreshold = 0.6) =>
  computeScore({ ratings, coverageThreshold });

describe("computeScore", () => {
  it("equal weights: the mean of the points", () => {
    const s = score([
      r("a", "meets"),
      r("b", "exceeds"),
      r("c", "partially_meets"),
      r("d", "below"),
    ]);
    expect(s.score).toBe(63); // (75 + 100 + 50 + 25) / 4 = 62.5 → 63
    expect(s.coverage).toBe(1);
    expect(s.formulaVersion).toBe(SCORE_FORMULA_VERSION);
  });

  it("custom weights", () => {
    // (3·100 + 1·25) / 4 = 81.25 → 81
    expect(score([r("a", "exceeds", 3), r("b", "below", 1)]).score).toBe(81);
  });

  it("not assessed and unconfirmed are excluded, never zero, but count toward coverage", () => {
    const s = score([r("a", "meets", 2), r("b", "not_assessed", 1), r("c", null, 1)], 0.5);
    expect(s.score).toBe(75);
    expect(s.coverage).toBe(0.5);
    expect(s.assessedWeight).toBe(2);
    expect(s.totalWeight).toBe(4);
    expect(s.breakdown).toEqual([
      { id: "a", level: "meets", points: 75, weight: 2 },
      { id: "b", level: "not_assessed", points: null, weight: 1 },
      { id: "c", level: null, points: null, weight: 1 },
    ]);
  });

  it("exactly at the threshold shows a number; just under shows Insufficient evidence", () => {
    const five = (n: number) =>
      Array.from({ length: 5 }, (_, i) => r(`c${i}`, i < n ? "meets" : "not_assessed"));
    expect(score(five(3)).score).toBe(75); // 60 %
    expect(score(five(3)).coverage).toBe(0.6);
    expect(score(five(2)).score).toBeNull(); // 40 %
    // 0.7 threshold, 7 of 10 weight assessed
    expect(score([r("a", "meets", 7), r("b", "not_assessed", 3)], 0.7).score).toBe(75);
  });

  it("rounds half up", () => {
    expect(score([r("a", "meets"), r("b", "exceeds")]).score).toBe(88); // 87.5
    expect(score([r("a", "below"), r("b", "partially_meets")]).score).toBe(38); // 37.5
  });

  it("empty input and nothing assessed give no score", () => {
    expect(score([])).toMatchObject({ score: null, coverage: 0, totalWeight: 0 });
    expect(score([r("a", "not_assessed")], 0)).toMatchObject({ score: null, coverage: 0 });
  });

  it("a single rating", () => {
    expect(score([r("a", "below")]).score).toBe(25);
  });

  it("a threshold of 0 still needs something assessed; 1 needs everything", () => {
    expect(score([r("a", "meets"), r("b", null)], 0).score).toBe(75);
    expect(score([r("a", "meets"), r("b", null)], 1).score).toBeNull();
  });

  it("rejects a weight that isn't a positive integer", () => {
    expect(() => score([r("a", "meets", 0)])).toThrow(RangeError);
    expect(() => score([r("a", "meets", 1.5)])).toThrow(RangeError);
  });
});

describe("computeScore properties (fast-check)", () => {
  const level = fc.constantFrom<RatingLevel | null>(...RATING_LEVELS, null);
  const ratings = fc.array(fc.record({ level, weight: fc.integer({ min: 1, max: 10 }) }), {
    minLength: 1,
    maxLength: 12,
  });
  const asRatings = (xs: { level: RatingLevel | null; weight: number }[]) =>
    xs.map((x, i) => r(`c${i}`, x.level, x.weight));

  it("a shown score is within 25..100", () => {
    fc.assert(
      fc.property(ratings, (xs) => {
        const s = score(asRatings(xs), 0);
        return s.score === null || (s.score >= 25 && s.score <= 100);
      }),
    );
  });

  it("adding a not-assessed rating never changes the score's value when one is shown", () => {
    fc.assert(
      fc.property(ratings, fc.integer({ min: 1, max: 10 }), (xs, w) => {
        const before = score(asRatings(xs), 0).score;
        const after = score([...asRatings(xs), r("extra", "not_assessed", w)], 0).score;
        return before === after;
      }),
    );
  });

  it("scaling every weight leaves score and coverage unchanged", () => {
    fc.assert(
      fc.property(ratings, fc.integer({ min: 2, max: 5 }), (xs, k) => {
        const a = score(asRatings(xs));
        const b = score(asRatings(xs.map((x) => ({ ...x, weight: x.weight * k }))));
        return a.score === b.score && a.coverage === b.coverage;
      }),
    );
  });

  it("raising one level never lowers the score", () => {
    const scored = fc.constantFrom<RatingLevel>("below", "partially_meets", "meets");
    const up: Record<string, RatingLevel> = {
      below: "partially_meets",
      partially_meets: "meets",
      meets: "exceeds",
    };
    fc.assert(
      fc.property(ratings, scored, fc.integer({ min: 1, max: 10 }), (xs, lv, w) => {
        const base = asRatings(xs);
        const a = score([...base, r("x", lv, w)], 0).score!;
        const b = score([...base, r("x", up[lv]!, w)], 0).score!;
        return b >= a;
      }),
    );
  });

  it("coverage is 1 when everything is assessed, and order doesn't matter", () => {
    const scored = fc.constantFrom<RatingLevel>("below", "partially_meets", "meets", "exceeds");
    fc.assert(
      fc.property(
        fc.array(fc.record({ level: scored, weight: fc.integer({ min: 1, max: 10 }) }), {
          minLength: 1,
          maxLength: 10,
        }),
        (xs) => {
          const a = score(asRatings(xs));
          const b = score(asRatings([...xs].reverse()));
          return a.coverage === 1 && a.score === b.score;
        },
      ),
    );
  });
});

describe("knockOutFlags (D11)", () => {
  it("flags only criteria a person confirmed as not met", () => {
    expect(
      knockOutFlags([
        { id: "k1", label: "AWS certification", confirmed: "not_met" },
        { id: "k2", label: "Right to work", confirmed: "met" },
        { id: "k3", label: "On-call", confirmed: "unknown" },
        { id: "k4", label: "Night shifts", confirmed: null },
      ]),
    ).toEqual([{ id: "k1", label: "AWS certification" }]);
  });
});
