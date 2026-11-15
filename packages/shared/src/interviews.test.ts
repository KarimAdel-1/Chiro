import { describe, expect, it } from "vitest";
import {
  countWords,
  DEFAULT_ROUND_TYPES,
  PLAN_QUESTION_COUNT_DEFAULT,
  PLAN_QUESTION_COUNT_MIN,
  PLAN_QUESTION_LIMIT,
  PLANNED_DURATION_MAX,
  PLANNED_DURATION_MIN,
} from "./interviews";

describe("interview defaults (spec 05 D1, D4)", () => {
  it("lists the confirmed round types and durations", () => {
    expect(DEFAULT_ROUND_TYPES.map((r) => [r.key, r.label, r.defaultDurationMin])).toEqual([
      ["screening", "Screening", 30],
      ["technical", "Technical", 60],
      ["behavioural", "Behavioural", 45],
      ["final", "Final", 45],
    ]);
    for (const r of DEFAULT_ROUND_TYPES) {
      expect(r.defaultDurationMin).toBeGreaterThanOrEqual(PLANNED_DURATION_MIN);
      expect(r.defaultDurationMin).toBeLessThanOrEqual(PLANNED_DURATION_MAX);
      expect(r.key).toMatch(/^[a-z][a-z0-9_]{1,39}$/);
    }
  });

  it("keeps the default question count inside 3 to 20", () => {
    expect(PLAN_QUESTION_COUNT_MIN).toBe(3);
    expect(PLAN_QUESTION_LIMIT).toBe(20);
    expect(PLAN_QUESTION_COUNT_DEFAULT).toBe(8);
  });

  it("counts words by runs of non-space characters", () => {
    expect(countWords("")).toBe(0);
    expect(countWords("   ")).toBe(0);
    expect(countWords(" How did you\nscale  it? ")).toBe(5);
  });
});
