"use client";

import { useLocale } from "next-intl";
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

/**
 * The locale to format dates with, for `fmtLocale`. English keeps the browser's own region format,
 * which the server doesn't know, so the first render uses en-GB on both sides and the browser
 * switches right after hydration. Without this React sees different text and rebuilds the page.
 */
export function useDateLocale(): string | undefined {
  const locale = useLocale();
  const hydrated = useHydrated();
  if (locale !== "en") return locale;
  return hydrated ? undefined : "en-GB";
}

/** A date formatter for client components: same text on the server and in the first browser render. */
export function useDateFormat(options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const locale = useDateLocale();
  const timeZone = useTimeZone();
  return new Intl.DateTimeFormat(locale, { timeZone, ...options });
}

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

/** The UI language for date formatting: English keeps the browser's own region format. */
const fmtLocale = (locale?: string) => (!locale || locale === "en" ? undefined : locale);

export function formatTime(iso: string, timeZone?: string, locale?: string): string {
  return new Intl.DateTimeFormat(fmtLocale(locale), {
    timeZone,
    hour: "2-digit",
    minute: "2-digit",
  }).format(new Date(iso));
}

export function formatDay(iso: string, timeZone?: string, locale?: string): string {
  return new Intl.DateTimeFormat(fmtLocale(locale), {
    timeZone,
    weekday: "short",
    day: "numeric",
    month: "short",
  }).format(new Date(iso));
}

/** "Today", "Tomorrow", "Yesterday" or a weekday with its date. */
export function dayLabel(iso: string, now: Date, timeZone?: string, locale?: string): string {
  const d = dayOffset(new Date(iso), now, timeZone);
  if (d >= -1 && d <= 1) {
    const s = new Intl.RelativeTimeFormat(locale ?? "en", { numeric: "auto" }).format(d, "day");
    return s.charAt(0).toLocaleUpperCase(locale ?? "en") + s.slice(1);
  }
  return new Intl.DateTimeFormat(fmtLocale(locale), {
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
  const locale = useDateLocale();
  const now = new Date();
  const day = dayLabel(iso, now, tz, locale);
  const text =
    part === "time"
      ? formatTime(iso, tz, locale)
      : part === "day"
        ? day
        : `${day.length > 12 ? formatDay(iso, tz, locale) : day}, ${formatTime(iso, tz, locale)}`;
  return (
    <time dateTime={iso} className={className} suppressHydrationWarning>
      {text}
    </time>
  );
}
