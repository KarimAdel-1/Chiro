"use client";

import { useLocale } from "next-intl";
import { dayOffset, formatTime, useTimeZone } from "./local-time";
import { ScheduleWidget } from "./widgets";

/**
 * The "Schedule" widget on real interviews (spec 05 Req 10.7): the week strip and times are
 * computed in the viewer's time zone; the round tabs are the workspace's round types.
 */
export type ScheduleEntry = {
  id: string;
  scheduledAt: string;
  kind: string;
  title: string;
  href: string;
};

export function InterviewSchedule({
  entries,
  kinds,
  href,
}: {
  entries: ScheduleEntry[];
  kinds: string[];
  href?: string;
}) {
  const tz = useTimeZone();
  const locale = useLocale();
  const now = new Date();
  const days = Array.from({ length: 6 }, (_, i) => {
    const d = new Date(now.getTime() + (i - 2) * 86_400_000);
    const parts = new Intl.DateTimeFormat(locale === "en" ? "en-GB" : locale, {
      timeZone: tz,
      weekday: "short",
      day: "numeric",
    }).formatToParts(d);
    return {
      offset: i - 2,
      weekday: (parts.find((p) => p.type === "weekday")?.value ?? "").slice(0, 1),
      date: Number(parts.find((p) => p.type === "day")?.value ?? 0),
    };
  });
  const items = entries.map((e) => ({
    dayOffset: dayOffset(new Date(e.scheduledAt), now, tz),
    time: formatTime(e.scheduledAt, tz, locale),
    kind: e.kind,
    title: e.title,
    href: e.href,
  }));
  return <ScheduleWidget days={days} items={items} kinds={kinds} href={href} />;
}
