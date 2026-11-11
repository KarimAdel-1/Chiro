"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { ROLES, type Role } from "@/lib/demo/app-data";
import { Icon } from "../icons";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";
import { Pill, Tag } from "./kit";

const TABS: { id: "all" | Role["status"]; label: string }[] = [
  { id: "all", label: "All" },
  { id: "open", label: "Active" },
  { id: "paused", label: "Paused" },
  { id: "draft", label: "Draft" },
];

/** Role cards (designs/ TalentsPro "Active Roles"). */
export function RolesGrid({ base }: { base: string }) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("all");
  const [query, setQuery] = useState("");
  const roles = useMemo(
    () =>
      ROLES.filter(
        (r) =>
          (tab === "all" || r.status === tab) &&
          r.title.toLowerCase().includes(query.trim().toLowerCase()),
      ),
    [tab, query],
  );

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="-mx-1 flex w-[calc(100%+0.5rem)] gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] sm:mx-0 sm:w-auto sm:flex-wrap sm:px-0">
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
                  layoutId="roles-tab"
                  className="absolute inset-0 rounded-full bg-ink"
                  transition={{ type: "spring", stiffness: 420, damping: 36 }}
                />
              ) : null}
              <span className="relative">{t.label}</span>
            </button>
          ))}
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <label className="flex h-10 w-full items-center gap-2 rounded-full bg-white/80 px-4 sm:w-60">
            <Icon name="search" className="h-4 w-4 text-subtle" />
            <span className="sr-only">Search roles</span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by job title"
              className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-subtle sm:text-[13px]"
            />
          </label>
          <button
            type="button"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white/80"
          >
            <Icon name="filter" className="h-4 w-4" />
            <span className="sr-only">Filters</span>
          </button>
        </div>
      </div>

      <motion.ul layout className="grid gap-3 sm:grid-cols-2 2xl:grid-cols-3">
        <AnimatePresence initial={false}>
          {roles.map((r, i) => (
            <motion.li
              key={r.id}
              layout
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.4, ease: EASE_OUT, delay: i * 0.04 }}
            >
              <Link
                href={`${base}/candidates?role=${r.id}`}
                className="group block h-full rounded-[22px] border border-white/90 bg-white/70 p-5 backdrop-blur-xl transition-colors hover:bg-white"
              >
                <div className="flex items-start justify-between gap-3">
                  <h3 className="text-[17px] font-medium tracking-[-0.01em]">{r.title}</h3>
                  {r.status !== "open" ? (
                    <Pill tone={r.status === "paused" ? "amber" : "grey"} dot={false}>
                      {r.status === "paused" ? "Paused" : "Draft"}
                    </Pill>
                  ) : null}
                </div>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  <Tag>{r.type}</Tag>
                  <Tag>{r.level}</Tag>
                  <Tag>{r.location}</Tag>
                </div>
                <div className="mt-8 flex items-end justify-between gap-3">
                  <div>
                    <p className="text-[11.5px] text-subtle">
                      {r.competencies.length} competencies
                    </p>
                    <p className="mt-0.5 text-[15px] font-medium">{r.salary}</p>
                  </div>
                  <span className="flex h-10 items-center gap-2 rounded-full border border-line/60 bg-white px-3.5 text-[13px] tabular-nums transition-colors group-hover:border-line-strong">
                    <Icon name="candidates" className="h-4 w-4 text-muted" />
                    {r.applicants}
                  </span>
                </div>
              </Link>
            </motion.li>
          ))}
        </AnimatePresence>
      </motion.ul>
      {roles.length === 0 ? (
        <p className="py-14 text-center text-[13px] text-subtle">No roles match.</p>
      ) : null}
    </div>
  );
}
