"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import type { ReportListItem } from "@/server/services/assessments";
import { Icon } from "../icons";
import { Avatar } from "../marketing/animated/kit";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";
import { Pill } from "./kit";
import { LocalDateTime } from "./local-time";
import { ScoreRing } from "./score-ring";

/** Reports (spec 03 task 6.3): one card per interview review, newest first. */

type Status = ReportListItem["status"];

const TABS: { id: "all" | Status; label: string }[] = [
  { id: "all", label: "All" },
  { id: "needs_review", label: "Needs review" },
  { id: "draft", label: "Draft" },
  { id: "approved", label: "Approved" },
];

export const STATUS: Record<Status, { label: string; tone: "violet" | "grey" | "green" }> = {
  needs_review: { label: "Needs review", tone: "violet" },
  draft: { label: "Draft", tone: "grey" },
  approved: { label: "Approved", tone: "green" },
};

export function ReportsList({ base, items }: { base: string; items: ReportListItem[] }) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("all");
  const list = items.filter((r) => tab === "all" || r.status === tab);
  return (
    <div className="grid gap-4">
      <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:px-0">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            onClick={() => setTab(t.id)}
            aria-pressed={tab === t.id}
            className={cx(
              "relative h-10 shrink-0 rounded-full px-4 text-[13px] transition-colors",
              tab === t.id ? "text-white" : "bg-white/70 text-muted hover:text-ink",
            )}
          >
            {tab === t.id ? (
              <motion.span
                layoutId="rep-tab"
                className="absolute inset-0 rounded-full bg-ink"
                transition={{ type: "spring", stiffness: 420, damping: 36 }}
              />
            ) : null}
            <span className="relative">{t.label}</span>
          </button>
        ))}
      </div>

      {list.length === 0 ? (
        <p className="rounded-[22px] border border-white/90 bg-white/70 p-6 text-[13px] text-subtle">
          {items.length === 0
            ? "No reports yet. After an interview, its review is drafted here for the interviewer to confirm."
            : "Nothing in this tab."}
        </p>
      ) : null}

      <motion.ul layout className="grid gap-3 xl:grid-cols-2">
        <AnimatePresence initial={false}>
          {list.map((r, i) => (
            <motion.li
              key={r.assessmentId}
              layout
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.98 }}
              transition={{ duration: 0.4, ease: EASE_OUT, delay: Math.min(i, 8) * 0.05 }}
            >
              <Link
                href={`${base}/interviews/${r.interviewId}/review`}
                className="group flex h-full flex-col rounded-[22px] border border-white/90 bg-white/70 p-5 backdrop-blur-xl transition-colors hover:bg-white"
              >
                <div className="flex items-start gap-3">
                  <Avatar name={r.candidateName} size={42} />
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-[15px] font-medium">{r.candidateName}</p>
                    <p className="truncate text-[12px] text-subtle">
                      {r.roleTitle} · version {r.version}
                    </p>
                  </div>
                  <ScoreRing value={r.confirmedScore} size={46} stroke={4} />
                </div>
                {r.summary ? (
                  <p className="mt-4 line-clamp-2 text-[13px] leading-relaxed text-muted">
                    {r.summary}
                  </p>
                ) : null}
                <div className="mt-auto flex items-center justify-between pt-5 text-[12px] text-subtle">
                  <Pill tone={STATUS[r.status].tone} dot={false}>
                    {STATUS[r.status].label}
                  </Pill>
                  <span className="flex items-center gap-1.5">
                    Updated <LocalDateTime iso={r.updatedAt} />
                    <Icon
                      name="arrowRight"
                      className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                    />
                  </span>
                </div>
              </Link>
            </motion.li>
          ))}
        </AnimatePresence>
      </motion.ul>
    </div>
  );
}
