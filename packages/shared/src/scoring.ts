/**
 * The candidate score (spec 03 Req 6, docs/product/agents.md §3): deterministic code, never a
 * model's guess. Confirmed (or, for the draft score, proposed) rubric levels map to points, are
 * weighted by the policy's competency weights over the assessed competencies, and are shown only
 * when the assessed weight reaches the coverage threshold. It takes IDs, levels and weights only:
 * no names, text or demographic data (Req 6.7).
 */

export const SCORE_FORMULA_VERSION = "1" as const;

/** Rubric levels plus the rating outcome "Not assessed" (never counted as zero, FR-603). */
export const RATING_LEVELS = [
  "below",
  "partially_meets",
  "meets",
  "exceeds",
  "not_assessed",
] as const;
export type RatingLevel = (typeof RATING_LEVELS)[number];

export const LEVEL_POINTS = { below: 25, partially_meets: 50, meets: 75, exceeds: 100 } as const;

export const RATING_LABELS: Record<RatingLevel, string> = {
  below: "Below",
  partially_meets: "Partially meets",
  meets: "Meets",
  exceeds: "Exceeds",
  not_assessed: "Not assessed",
};

/** The workspace default coverage threshold (Req 1.1). */
export const DEFAULT_COVERAGE_THRESHOLD = 0.6;

export const POLICY_RESULTS = ["met", "not_met", "unknown"] as const;
export type PolicyResult = (typeof POLICY_RESULTS)[number];

export type ScoreRating = {
  id: string;
  /** `null`: not confirmed yet (confirmed score) or no proposal (draft score). */
  level: RatingLevel | null;
  /** Positive integer weight from the policy version. */
  weight: number;
};

export type ScoreLine = {
  id: string;
  level: RatingLevel | null;
  points: number | null;
  weight: number;
};

export type ScoreResult = {
  /** `null`: "Insufficient evidence" (coverage under the threshold, or nothing assessed). */
  score: number | null;
  /** Assessed weight over total weight, 0..1, rounded to three decimals. */
  coverage: number;
  assessedWeight: number;
  totalWeight: number;
  breakdown: ScoreLine[];
  formulaVersion: typeof SCORE_FORMULA_VERSION;
};

const isScored = (level: RatingLevel | null): level is keyof typeof LEVEL_POINTS =>
  level !== null && level !== "not_assessed";

export function computeScore(input: {
  ratings: readonly ScoreRating[];
  coverageThreshold: number;
}): ScoreResult {
  const threshold = Math.min(1, Math.max(0, input.coverageThreshold));
  let total = 0;
  let assessed = 0;
  let weighted = 0;
  const breakdown: ScoreLine[] = input.ratings.map((r) => {
    if (!Number.isInteger(r.weight) || r.weight <= 0)
      throw new RangeError(`computeScore: weight must be a positive integer (${r.id})`);
    total += r.weight;
    if (!isScored(r.level)) return { id: r.id, level: r.level, points: null, weight: r.weight };
    const points = LEVEL_POINTS[r.level];
    assessed += r.weight;
    weighted += r.weight * points;
    return { id: r.id, level: r.level, points, weight: r.weight };
  });
  // Integer arithmetic: weights and points are integers, so the ratio is exact before rounding.
  const coverage = total ? assessed / total : 0;
  // Compare as integers so exactly-at-threshold isn't lost to floating point (60 % of 5 = 3).
  const meets = assessed > 0 && assessed * 1000 >= Math.round(threshold * 1000) * total;
  return {
    score: meets ? roundHalfUp(weighted, assessed) : null,
    coverage: Math.round(coverage * 1000) / 1000,
    assessedWeight: assessed,
    totalWeight: total,
    breakdown,
    formulaVersion: SCORE_FORMULA_VERSION,
  };
}

/** a / b rounded half up, for non-negative integers. */
function roundHalfUp(a: number, b: number): number {
  return Math.floor((2 * a + b) / (2 * b));
}

export type KnockOutFlag = { id: string; label: string };

/**
 * Knock-out flags shown beside the score (D11): only criteria a person confirmed as `not_met`.
 * They never change the score and never filter, hide or move a candidate.
 */
export function knockOutFlags(
  checks: readonly { id: string; label: string; confirmed: PolicyResult | null }[],
): KnockOutFlag[] {
  return checks.filter((c) => c.confirmed === "not_met").map((c) => ({ id: c.id, label: c.label }));
}
