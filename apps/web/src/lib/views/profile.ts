import type { CandidateProfileData } from "@ii/validation";

/**
 * Derived profile values are code, not AI (spec 04 design, "Profile data"). Years of experience
 * = the merged date ranges of the work history, overlaps counted once; "present" = `now`.
 * Returns null when no entry has a start date.
 */
export function experienceYears(
  experience: CandidateProfileData["experience"],
  now = new Date(),
): number | null {
  const toMonth = (v: string) => {
    const [y, m] = v.split("-").map(Number);
    return y! * 12 + ((m ?? 1) - 1);
  };
  const nowMonth = now.getUTCFullYear() * 12 + now.getUTCMonth();
  const ranges = experience
    .filter((e) => e.start)
    .map((e) => {
      const start = toMonth(e.start!);
      const end =
        !e.end || e.end === "present" ? nowMonth : toMonth(e.end) + (e.end.includes("-") ? 1 : 12);
      return [start, Math.max(start, end)] as const;
    })
    .sort((a, b) => a[0] - b[0]);
  if (ranges.length === 0) return null;
  let months = 0;
  let [curStart, curEnd] = ranges[0]!;
  for (const [s, e] of ranges.slice(1)) {
    if (s <= curEnd) curEnd = Math.max(curEnd, e);
    else {
      months += curEnd - curStart;
      [curStart, curEnd] = [s, e];
    }
  }
  months += curEnd - curStart;
  return Math.floor(months / 12);
}

/** "Mar 2022 – Present" from YYYY or YYYY-MM values. */
export function periodLabel(start?: string, end?: string): string | null {
  if (!start) return null;
  const fmt = (v: string) => {
    const [y, m] = v.split("-");
    if (!m) return y!;
    return new Date(Date.UTC(Number(y), Number(m) - 1, 1)).toLocaleDateString("en-GB", {
      month: "short",
      year: "numeric",
      timeZone: "UTC",
    });
  };
  return `${fmt(start)} – ${!end || end === "present" ? "Present" : fmt(end)}`;
}
