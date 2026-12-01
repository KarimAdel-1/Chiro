"use client";

import { AnimatePresence, motion } from "motion/react";
import { GhostEmpty } from "./ghost-empty";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import {
  BOARD_TABS,
  withSessionState,
  type Interview,
  type SessionState,
} from "@/lib/views/interviews";
import { Icon } from "../icons";
import { Avatar } from "../marketing/animated/kit";
import { EASE_OUT } from "../motion/reveal";
import { defaultLabel } from "@/i18n/labels";
import { cx } from "../ui";
import { Pill } from "./kit";
import { dayKey, dayLabel, formatTime, useTimeZone, useDateLocale } from "./local-time";
import { PrepStatusPill } from "./prep-status";
import { useDashboardStatus } from "./use-dashboard-status";

/**
 * Interviews grouped by day, with tabs (Upcoming / Awaiting review / Completed). Rows come from
 * the page (real interviews mapped by `toBoardStatus`); cancelled interviews aren't on the board.
 */
export function InterviewBoard({
  base,
  interviews: initial,
  showUnassigned,
  realtimeUrl = null,
  workspaceId = "",
}: {
  base: string;
  interviews: Interview[];
  /** Owners and recruiters see "No interviewer assigned" (Req 2.9). */
  showUnassigned: boolean;
  /** Spec 06: the dashboard status feed, so rows follow sessions without a reload. */
  realtimeUrl?: string | null;
  workspaceId?: string;
}) {
  const tr = useTranslations("board");
  const locale = useDateLocale();
  const [interviews, setInterviews] = useState(initial);
  useEffect(() => setInterviews(initial), [initial]);
  const onStatus = useCallback((interviewId: string, s: SessionState) => {
    setInterviews((rows) =>
      rows.flatMap((r) => {
        if (r.id !== interviewId) return [r];
        // The feed knows sessions, not reports: a row already Completed stays Completed.
        const next = withSessionState(r, { ...s, reportApproved: r.status === "completed" });
        return next ? [next] : [];
      }),
    );
  }, []);
  useDashboardStatus(realtimeUrl, workspaceId, onStatus);
  const [tab, setTab] = useState<(typeof BOARD_TABS)[number]["id"]>("upcoming");
  const tz = useTimeZone();
  const now = new Date();
  const inTab = (t: (typeof BOARD_TABS)[number], i: Interview) =>
    (t.statuses as readonly string[]).includes(i.status);
  const t = BOARD_TABS.find((x) => x.id === tab)!;
  const list = interviews
    .filter((i) => inTab(t, i))
    .sort((a, b) => a.scheduledAt.localeCompare(b.scheduledAt));
  const days = [...new Set(list.map((i) => dayKey(new Date(i.scheduledAt), tz)))];

  return (
    <div className="rounded-[24px] border border-white/90 bg-white/55 p-3 backdrop-blur-xl sm:p-4">
      <div className="flex gap-1.5 overflow-x-auto px-1 pb-3 [scrollbar-width:none] sm:flex-wrap">
        {BOARD_TABS.map((x) => {
          const n = interviews.filter((i) => inTab(x, i)).length;
          return (
            <button
              key={x.id}
              type="button"
              onClick={() => setTab(x.id)}
              aria-pressed={tab === x.id}
              className={cx(
                "relative flex h-10 shrink-0 items-center gap-2 rounded-full px-4 text-[13px] transition-colors",
                tab === x.id ? "text-white" : "bg-white/80 text-muted hover:text-ink",
              )}
            >
              {tab === x.id ? (
                <motion.span
                  layoutId="iv-tab"
                  className="absolute inset-0 rounded-full bg-ink"
                  transition={{ type: "spring", stiffness: 420, damping: 36 }}
                />
              ) : null}
              <span className="relative">{tr(`tabs.${x.id}`)}</span>
              <span
                className={cx(
                  "relative rounded-full px-1.5 text-[11px] tabular-nums",
                  tab === x.id ? "bg-white/20" : "bg-surface",
                )}
              >
                {n}
              </span>
            </button>
          );
        })}
      </div>

      <AnimatePresence mode="wait">
        <motion.div
          key={tab}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          exit={{ opacity: 0, y: -6 }}
          transition={{ duration: 0.3, ease: EASE_OUT }}
          className="grid gap-4"
        >
          {days.map((d) => {
            const rows = list.filter((i) => dayKey(new Date(i.scheduledAt), tz) === d);
            return (
              <section key={d}>
                <h3 className="px-2 pb-2 text-[12.5px] text-subtle" suppressHydrationWarning>
                  {dayLabel(rows[0]!.scheduledAt, now, tz, locale)}
                </h3>
                <ul className="grid gap-2">
                  {rows.map((i) => (
                    <Row key={i.id} i={i} base={base} tz={tz} showUnassigned={showUnassigned} />
                  ))}
                </ul>
              </section>
            );
          })}
          {list.length === 0 ? (
            <GhostEmpty>
              {tab === "upcoming"
                ? tr("empty.upcoming")
                : tab === "review"
                  ? tr("empty.review")
                  : tr("empty.done")}
            </GhostEmpty>
          ) : null}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

const FAILURE_KEYS = new Set(["UPLOAD_FAILED", "UPLOAD_ABANDONED", "CHECKSUM_MISMATCH"]);

function Row({
  i,
  base,
  tz,
  showUnassigned,
}: {
  i: Interview;
  base: string;
  tz: string | undefined;
  showUnassigned: boolean;
}) {
  const tr = useTranslations("board");
  const locale = useDateLocale();
  const td = useTranslations("defaults");
  const failed = i.failureCode && FAILURE_KEYS.has(i.failureCode) ? i.failureCode : "default";
  const briefing = `${base}/interviews/${i.id}`;
  const who =
    i.interviewers.length > 0
      ? i.interviewers.join(", ")
      : showUnassigned
        ? tr("noInterviewer")
        : null;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[20px] bg-white/85 p-3 sm:flex-nowrap sm:pr-4">
      <div className="w-16 shrink-0 text-center">
        <p
          className="text-[20px] leading-none font-light tracking-[-0.03em] tabular-nums"
          suppressHydrationWarning
        >
          {formatTime(i.scheduledAt, tz, locale)}
        </p>
        <p className="mt-1 text-[11px] text-subtle">{tr("minutes", { n: i.durationMin })}</p>
      </div>
      <span className="hidden h-10 w-px bg-line sm:block" />
      <Link href={briefing} className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar name={i.candidateName} size={38} />
        <span className="min-w-0">
          <span className="block truncate text-[14px] font-medium">{i.candidateName}</span>
          <span className="block truncate text-[12px] text-subtle">
            {defaultLabel(td, "round", i.kind)} · {i.roleTitle}
          </span>
        </span>
      </Link>
      {i.mode ? (
        <span className="hidden items-center gap-1.5 text-[12px] text-muted md:flex">
          <Icon name={i.mode === "In person" ? "team" : "video"} className="h-4 w-4" />
          {i.mode === "In person" ? tr("inPerson") : tr("videoCall")}
        </span>
      ) : null}
      {who ? (
        <span
          className={cx(
            "hidden w-32 truncate text-[12px] lg:block",
            i.interviewers.length ? "text-muted" : "text-warning",
          )}
          title={who}
        >
          {who}
        </span>
      ) : null}
      {i.prepStatus ? (
        <span className="hidden xl:block">
          <PrepStatusPill status={i.prepStatus} />
        </span>
      ) : null}
      <div className="flex w-full shrink-0 items-center gap-2 border-t border-line/60 pt-3 sm:w-auto sm:border-0 sm:pt-0 [&>*]:flex-1 [&>*]:justify-center sm:[&>*]:flex-none">
        {i.status === "scheduled" || i.status === "live" ? (
          <>
            {i.liveLabel ? (
              <Pill tone="violet">
                {i.liveLabel === "Syncing" ? tr("syncing") : tr("inProgress")}
              </Pill>
            ) : null}
            <Link
              href={briefing}
              className="flex h-9 items-center rounded-full border border-line px-3.5 text-[12.5px] font-medium hover:bg-surface"
            >
              {tr("briefing")}
            </Link>
            {/* Opens the launch tab, which hands the interview to the desktop app (records there). */}
            <a
              href={`${briefing}/launch`}
              target="_blank"
              rel="noopener"
              title={tr("startTitle")}
              aria-label={tr("startLabel", { name: i.candidateName })}
              className="flex h-9 items-center gap-1.5 rounded-full bg-ink px-3.5 text-[12.5px] font-medium text-white hover:bg-[#26262c]"
            >
              <Icon name="desktop" className="h-4 w-4" /> {tr("start")}
            </a>
          </>
        ) : i.status === "awaiting_review" || i.status === "failed" ? (
          <>
            {i.status === "failed" ? (
              <span title={tr(`failure.${failed}`)} className="flex items-center gap-2">
                <Pill tone="red">{tr("failed")}</Pill>
                {i.failedReason ? (
                  <span className="hidden max-w-[220px] truncate text-[12px] text-muted lg:inline">
                    {tr(`failure.${failed}`)}
                  </span>
                ) : null}
              </span>
            ) : null}
            {i.coverage !== undefined ? (
              <Pill tone="violet" dot={false}>
                {tr("coverage", { n: i.coverage })}
              </Pill>
            ) : null}
            {i.status === "awaiting_review" || i.reviewHref ? (
              <Link
                href={i.reviewHref ?? `${briefing}/review`}
                className="flex h-9 items-center gap-1.5 rounded-full bg-ink px-3.5 text-[12.5px] font-medium text-white"
              >
                {tr("review")} <Icon name="arrowRight" className="h-3.5 w-3.5" />
              </Link>
            ) : (
              <Link
                href={briefing}
                className="flex h-9 items-center rounded-full border border-line px-3.5 text-[12.5px] font-medium hover:bg-surface"
              >
                {tr("open")}
              </Link>
            )}
          </>
        ) : (
          <>
            <Pill tone="green">{tr("done")}</Pill>
            {/* Spec 03: the approved report. */}
            <Link
              href={`${briefing}/review`}
              className="flex h-9 items-center rounded-full border border-line px-3.5 text-[12.5px] font-medium hover:bg-surface"
            >
              {tr("report")}
            </Link>
          </>
        )}
      </div>
    </li>
  );
}
