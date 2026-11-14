/**
 * Candidate score as the screens show it (docs/product/agents.md §3). The real value comes from
 * `computeScore` (spec 03); until then candidates are "Not scored". Only confirmed ratings count,
 * "not assessed" is excluded, and coverage under the threshold shows "Insufficient evidence".
 */
export type Score = {
  value: number | null;
  coverage: number;
  state: "confirmed" | "awaiting_review" | "not_interviewed" | "insufficient";
};

export const NOT_SCORED: Score = { value: null, coverage: 0, state: "not_interviewed" };
