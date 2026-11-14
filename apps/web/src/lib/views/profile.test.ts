import { describe, expect, it } from "vitest";
import { experienceYears, periodLabel } from "./profile";

const fact = (text: string) => ({
  id: "f_abcdefgh",
  text,
  source: { kind: "added" as const, by: "00000000-0000-4000-8000-000000000000" },
});
const job = (start?: string, end?: string) => ({
  id: `e-${start}`,
  company: fact("Co"),
  title: fact("Engineer"),
  start,
  end,
  points: [],
});
const NOW = new Date(Date.UTC(2026, 10, 15)); // Nov 2026

describe("experienceYears (spec 04: derived in code)", () => {
  it("adds separate ranges", () => {
    expect(experienceYears([job("2018-01", "2020-12"), job("2021-01", "2023-12")], NOW)).toBe(6);
  });

  it("counts overlapping ranges once", () => {
    expect(experienceYears([job("2018-01", "2022-12"), job("2020-01", "2021-12")], NOW)).toBe(5);
  });

  it("treats present and a missing end as now", () => {
    expect(experienceYears([job("2022-11", "present")], NOW)).toBe(4);
    expect(experienceYears([job("2022-11")], NOW)).toBe(4);
  });

  it("reads year-only dates as whole years", () => {
    expect(experienceYears([job("2019", "2020")], NOW)).toBe(2);
  });

  it("returns null without start dates", () => {
    expect(experienceYears([job(undefined, "2020")], NOW)).toBeNull();
    expect(experienceYears([], NOW)).toBeNull();
  });
});

describe("periodLabel", () => {
  it("formats months and present", () => {
    expect(periodLabel("2022-03", "present")).toBe("Mar 2022 – Present");
    expect(periodLabel("2019", "2021")).toBe("2019 – 2021");
    expect(periodLabel(undefined)).toBeNull();
  });
});
