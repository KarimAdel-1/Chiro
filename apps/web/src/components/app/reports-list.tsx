"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import {
  LEVEL_POINTS,
  REPORTS,
  type Report,
  candidateById,
  roleById,
  scoreOf,
} from "@/lib/demo/app-data";
import { Icon } from "../icons";
import { Avatar } from "../marketing/animated/kit";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";
import { Pill } from "./kit";
import { ScoreRing } from "./score-ring";

const TABS: { id: "all" | Report["status"]; label: string }[] = [
  { id: "all", label: "All" },
  { id: "needs_review", label: "Needs review" },
  { id: "draft", label: "Draft" },
  { id: "approved", label: "Approved" },
];

export const STATUS: Record<
  Report["status"],
  { label: string; tone: "violet" | "grey" | "green" }
> = {
  needs_review: { label: "Needs review", tone: "violet" },
  draft: { label: "Draft", tone: "grey" },
  approved: { label: "Approved", tone: "green" },
};

export function ReportsList({ base }: { base: string }) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("all");
  const list = REPORTS.filter((r) => tab === "all" || r.status === tab);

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

      <motion.ul layout className="grid gap-3 xl:grid-cols-2">
        <AnimatePresence initial={false}>
          {list.map((r, i) => {
            const c = candidateById(r.candidateId)!;
            const role = roleById(r.roleId)!;
            const score = scoreOf(c);
            const confirmed = r.status === "approved";
            return (
              <motion.li
                key={r.id}
                layout
                initial={{ opacity: 0, y: 12 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.98 }}
                transition={{ duration: 0.4, ease: EASE_OUT, delay: i * 0.05 }}
              >
                <Link
                  href={`${base}/reports/${r.id}`}
                  className="group flex h-full flex-col rounded-[22px] border border-white/90 bg-white/70 p-5 backdrop-blur-xl transition-colors hover:bg-white"
                >
                  <div className="flex items-start gap-3">
                    <Avatar name={c.name} size={42} />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[15px] font-medium">{c.name}</p>
                      <p className="truncate text-[12px] text-subtle">
                        {role.title} · {r.interviewer}
                      </p>
                    </div>
                    <ScoreRing value={confirmed ? score.value : null} size={46} stroke={4} />
                  </div>
                  <p className="mt-4 line-clamp-2 text-[13px] leading-relaxed text-muted">
                    {r.summary}
                  </p>
                  <div className="mt-4 flex gap-1">
                    {c.ratings.map((x) => (
                      <span
                        key={x.competency}
                        title={x.competency}
                        className="h-1.5 flex-1 overflow-hidden rounded-full bg-ink/[0.07]"
                      >
                        {x.level !== "not_assessed" ? (
                          <span
                            className="block h-full rounded-full bg-ink"
                            style={{ width: `${LEVEL_POINTS[x.level]}%` }}
                          />
                        ) : null}
                      </span>
                    ))}
                  </div>
                  <div className="mt-auto flex items-center justify-between pt-5 text-[12px] text-subtle">
                    <Pill tone={STATUS[r.status].tone} dot={false}>
                      {STATUS[r.status].label}
                    </Pill>
                    <span className="flex items-center gap-1.5">
                      Updated {r.updated}
                      <Icon
                        name="arrowRight"
                        className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5"
                      />
                    </span>
                  </div>
                </Link>
              </motion.li>
            );
          })}
        </AnimatePresence>
      </motion.ul>
    </div>
  );
}
