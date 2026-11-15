import { describe, expect, it } from "vitest";
import { dayKey, dayLabel, dayOffset } from "./local-time";

/** Spec 05 Req 10.6: interview dates grouped and labelled in the viewer's time zone. */
describe("local-time helpers", () => {
  const now = new Date("2026-11-15T23:30:00Z");

  it("groups by the calendar day of the given time zone", () => {
    expect(dayKey(new Date("2026-11-15T23:30:00Z"), "UTC")).toBe("2026-11-15");
    // Already the 16th in Amsterdam.
    expect(dayKey(new Date("2026-11-15T23:30:00Z"), "Europe/Amsterdam")).toBe("2026-11-16");
  });

  it("counts whole days from today in that zone", () => {
    expect(dayOffset(new Date("2026-11-16T09:00:00Z"), now, "UTC")).toBe(1);
    expect(dayOffset(new Date("2026-11-16T09:00:00Z"), now, "Europe/Amsterdam")).toBe(0);
    expect(dayOffset(new Date("2026-11-13T09:00:00Z"), now, "UTC")).toBe(-2);
  });

  it("says Today, Tomorrow and Yesterday, and a weekday otherwise", () => {
    expect(dayLabel("2026-11-15T10:00:00Z", now, "UTC")).toBe("Today");
    expect(dayLabel("2026-11-16T10:00:00Z", now, "UTC")).toBe("Tomorrow");
    expect(dayLabel("2026-11-14T10:00:00Z", now, "UTC")).toBe("Yesterday");
    expect(dayLabel("2026-11-20T10:00:00Z", now, "UTC")).toMatch(/20/);
  });
});
