"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useState } from "react";
import { INTERVIEWS, type Interview, candidateById, roleById } from "@/lib/demo/app-data";
import { candidateSearch } from "@/lib/links";
import { Icon } from "../icons";
import { Avatar } from "../marketing/animated/kit";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";
import { Pill } from "./kit";

const TABS = [
  { id: "upcoming", label: "Upcoming", test: (i: Interview) => i.status === "scheduled" },
  {
    id: "review",
    label: "Awaiting review",
    test: (i: Interview) => i.status === "awaiting_review",
  },
  { id: "done", label: "Completed", test: (i: Interview) => i.status === "completed" },
] as const;

/** Interviews grouped by day, with tabs (Upcoming / Awaiting review / Completed). */
export function InterviewBoard({
  base,
  dayLabels,
}: {
  base: string;
  dayLabels: Record<number, string>;
}) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("upcoming");
  const t = TABS.find((x) => x.id === tab)!;
  const list = INTERVIEWS.filter(t.test).sort(
    (a, b) => a.dayOffset - b.dayOffset || a.time.localeCompare(b.time),
  );
  const days = [...new Set(list.map((i) => i.dayOffset))];

  return (
    <div className="rounded-[24px] border border-white/90 bg-white/55 p-3 backdrop-blur-xl sm:p-4">
      <div className="flex gap-1.5 overflow-x-auto px-1 pb-3 [scrollbar-width:none] sm:flex-wrap">
        {TABS.map((x) => {
          const n = INTERVIEWS.filter(x.test).length;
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
              <span className="relative">{x.label}</span>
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
          {days.map((d) => (
            <section key={d}>
              <h3 className="px-2 pb-2 text-[12.5px] text-subtle">{dayLabels[d]}</h3>
              <ul className="grid gap-2">
                {list
                  .filter((i) => i.dayOffset === d)
                  .map((i) => (
                    <Row key={i.id} i={i} base={base} />
                  ))}
              </ul>
            </section>
          ))}
          {list.length === 0 ? (
            <p className="py-14 text-center text-[13px] text-subtle">Nothing here.</p>
          ) : null}
        </motion.div>
      </AnimatePresence>
    </div>
  );
}

function Row({ i, base }: { i: Interview; base: string }) {
  const c = candidateById(i.candidateId)!;
  const role = roleById(i.roleId)!;
  return (
    <li className="flex flex-wrap items-center gap-x-4 gap-y-3 rounded-[20px] bg-white/85 p-3 sm:flex-nowrap sm:pr-4">
      <div className="w-16 shrink-0 text-center">
        <p className="text-[20px] leading-none font-light tracking-[-0.03em] tabular-nums">
          {i.time}
        </p>
        <p className="mt-1 text-[11px] text-subtle">{i.duration}</p>
      </div>
      <span className="hidden h-10 w-px bg-line sm:block" />
      <Link href={candidateSearch(base, c.name)} className="flex min-w-0 flex-1 items-center gap-3">
        <Avatar name={c.name} size={38} />
        <span className="min-w-0">
          <span className="block truncate text-[14px] font-medium">{c.name}</span>
          <span className="block truncate text-[12px] text-subtle">
            {i.kind} · {role.title}
          </span>
        </span>
      </Link>
      <span className="hidden items-center gap-1.5 text-[12px] text-muted md:flex">
        <Icon name={i.mode === "In person" ? "team" : "video"} className="h-4 w-4" />
        {i.mode}
      </span>
      <span className="hidden w-28 truncate text-[12px] text-muted lg:block">{i.interviewer}</span>
      <div className="flex w-full shrink-0 items-center gap-2 border-t border-line/60 pt-3 sm:w-auto sm:border-0 sm:pt-0 [&>*]:flex-1 [&>*]:justify-center sm:[&>*]:flex-none">
        {i.status === "scheduled" ? (
          <>
            <Link
              href={candidateSearch(base, c.name)}
              className="flex h-9 items-center rounded-full border border-line px-3.5 text-[12.5px] font-medium hover:bg-surface"
            >
              Briefing
            </Link>
            {i.dayOffset === 0 ? (
              <button
                type="button"
                className="flex h-9 items-center gap-1.5 rounded-full bg-ink px-3.5 text-[12.5px] font-medium text-white hover:bg-[#26262c]"
              >
                <Icon name="desktop" className="h-4 w-4" /> Start
              </button>
            ) : null}
          </>
        ) : i.status === "awaiting_review" ? (
          <>
            <Pill tone="violet" dot={false}>
              Coverage {i.coverage}%
            </Pill>
            <Link
              href={`${base}/reports/r1`}
              className="flex h-9 items-center gap-1.5 rounded-full bg-ink px-3.5 text-[12.5px] font-medium text-white"
            >
              Review <Icon name="arrowRight" className="h-3.5 w-3.5" />
            </Link>
          </>
        ) : (
          <Pill tone="green">Done</Pill>
        )}
      </div>
    </li>
  );
}
