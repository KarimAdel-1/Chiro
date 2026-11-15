"use client";

import { useSyncExternalStore } from "react";

/**
 * Dates in the viewer's locale and time zone (spec 05 Req 10.6). The server doesn't know the
 * viewer's time zone, so the first render (server and hydration) formats in UTC, which gives the
 * same text on both sides; right after hydration the browser re-renders in its own zone.
 */

const noop = () => () => {};

export function useHydrated(): boolean {
  return useSyncExternalStore(
    noop,
    () => true,
    () => false,
  );
}

/** `undefined` means the browser's own time zone. */
export function useTimeZone(): string | undefined {
  return useHydrated() ? undefined : "UTC";
}

const DAY_MS = 24 * 60 * 60 * 1000;

/** A calendar day in a time zone, as `YYYY-MM-DD` (for grouping and comparing days). */
export function dayKey(date: Date, timeZone?: string): string {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
  }).formatToParts(date);
  const get = (t: string) => parts.find((p) => p.type === t)?.value ?? "";
  return `${get("year")}-${get("month")}-${get("day")}`;
}

/** Whole days from today to the day of `date` (0 = today), in a time zone. */
export function dayOffset(date: Date, now: Date, timeZone?: string): number {
  const a = Date.parse(`${dayKey(now, timeZone)}T00:00:00Z`);
  const b = Date.parse(`${dayKey(date, timeZone)}T00:00:00Z`);
  return Math.round((b - a) / DAY_MS);
}

export function formatTime(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function formatDay(iso: string, timeZone?: string): string {
  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(iso));
}

/** "Today", "Tomorrow", "Yesterday" or a weekday with its date. */
export function dayLabel(iso: string, now: Date, timeZone?: string): string {
  const d = dayOffset(new Date(iso), now, timeZone);
  if (d === 0) return "Today";
  if (d === 1) return "Tomorrow";
  if (d === -1) return "Yesterday";
  return new Intl.DateTimeFormat(undefined, {
    timeZone,
    weekday: "long",
    day: "numeric",
    month: "short",
  }).format(new Date(iso));
}

/** A date and time in the viewer's locale, e.g. "Today, 14:00" or "Thu 20 Nov, 09:30". */
export function LocalDateTime({
  iso,
  part = "datetime",
  className,
}: {
  iso: string;
  part?: "datetime" | "time" | "day";
  className?: string;
}) {
  const tz = useTimeZone();
  const now = new Date();
  const day = dayLabel(iso, now, tz);
  const text =
    part === "time"
      ? formatTime(iso, tz)
      : part === "day"
        ? day
        : `${day.length > 12 ? formatDay(iso, tz) : day}, ${formatTime(iso, tz)}`;
  return (
    <time dateTime={iso} className={className} suppressHydrationWarning>
      {text}
    </time>
  );
}
