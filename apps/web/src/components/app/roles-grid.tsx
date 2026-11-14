"use client";

import type { JobRoleStatus } from "@ii/shared";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type ReactNode } from "react";
import type { RoleCardView } from "@/lib/views/roles";
import { Icon } from "../icons";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";
import { Pill, Tag } from "./kit";

const TABS: { id: "all" | JobRoleStatus; label: string }[] = [
  { id: "all", label: "All" },
  { id: "open", label: "Active" },
  { id: "paused", label: "Paused" },
  { id: "draft", label: "Draft" },
];

/**
 * Role cards (designs/ TalentsPro "Active Roles"). Tabs and search live in the URL
 * (`?status=`, `?q=`) and the server filters (Req 2.3, 12.2).
 */
export function RolesGrid({
  base,
  roles,
  status,
  q,
  emptyAction,
}: {
  base: string;
  roles: RoleCardView[];
  status?: JobRoleStatus;
  q?: string;
  /** Shown when the workspace has no roles yet (e.g. a "New role" button for managers). */
  emptyAction?: ReactNode;
}) {
  const router = useRouter();
  const pathname = usePathname();
  const [pending, startTransition] = useTransition();
  const [query, setQuery] = useState(q ?? "");
  const tab = status ?? "all";

  const go = (next: { status?: string; q?: string }) => {
    const params = new URLSearchParams();
    const s = next.status ?? tab;
    const term = (next.q ?? query).trim();
    if (s !== "all") params.set("status", s);
    if (term) params.set("q", term);
    const qs = params.toString();
    startTransition(() => router.replace(qs ? `${pathname}?${qs}` : pathname, { scroll: false }));
  };

  // Search as you type, debounced; the server does the filtering.
  useEffect(() => {
    if (query.trim() === (q ?? "")) return;
    const t = window.setTimeout(() => go({ q: query }), 300);
    return () => window.clearTimeout(t);
    // Only the typed text triggers a search; `go` reads the current tab when it runs.
  }, [query]);

  const filtered = tab !== "all" || Boolean(q);

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="-mx-1 flex w-[calc(100%+0.5rem)] gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] sm:mx-0 sm:w-auto sm:flex-wrap sm:px-0">
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              onClick={() => go({ status: t.id })}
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
      </div>

      <motion.ul
        layout
        className={cx(
          "grid gap-3 transition-opacity sm:grid-cols-2 2xl:grid-cols-3",
          pending && "opacity-60",
        )}
      >
        <AnimatePresence initial={false}>
          {roles.map((r, i) => (
            <motion.li
              key={r.id}
              layout
              initial={{ opacity: 0, y: 12, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, scale: 0.97 }}
              transition={{ duration: 0.4, ease: EASE_OUT, delay: i * 0.04 }}
              className="group relative h-full rounded-[22px] border border-white/90 bg-white/70 p-5 backdrop-blur-xl transition-colors hover:bg-white"
            >
              <div className="flex items-start justify-between gap-3">
                <h3 className="text-[17px] font-medium tracking-[-0.01em]">
                  {/* Stretched link: the whole card opens the role. */}
                  <Link
                    href={`${base}/roles/${r.id}`}
                    className="after:absolute after:inset-0 after:rounded-[22px] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-accent"
                  >
                    {r.title}
                  </Link>
                </h3>
                {r.status !== "open" ? (
                  <Pill tone={r.status === "paused" ? "amber" : "grey"} dot={false}>
                    {r.status === "paused" ? "Paused" : "Draft"}
                  </Pill>
                ) : null}
              </div>
              <div className="mt-3 flex min-h-[26px] flex-wrap gap-1.5">
                {[r.employmentType, r.seniority, r.locationType]
                  .filter((t): t is string => Boolean(t))
                  .map((t) => (
                    <Tag key={t}>{t}</Tag>
                  ))}
              </div>
              <div className="mt-8 flex items-end justify-between gap-3">
                <div className="min-w-0">
                  <p className="text-[11.5px] text-subtle">
                    {r.competencies.length
                      ? `${r.competencies.length} ${r.competencies.length === 1 ? "competency" : "competencies"}`
                      : "No rubric yet"}
                  </p>
                  <p className="mt-0.5 truncate text-[15px] font-medium">
                    {r.salaryRange ?? r.team ?? " "}
                  </p>
                </div>
                <Link
                  href={`${base}/candidates?role=${r.id}`}
                  className="relative z-10 flex h-10 items-center gap-2 rounded-full border border-line/60 bg-white px-3.5 text-[13px] tabular-nums transition-colors hover:border-line-strong"
                >
                  <Icon name="candidates" className="h-4 w-4 text-muted" />
                  {r.counts.applicants}
                  <span className="sr-only">candidates for {r.title}</span>
                </Link>
              </div>
            </motion.li>
          ))}
        </AnimatePresence>
      </motion.ul>
      {roles.length === 0 ? (
        <div className="py-14 text-center text-[13px] text-subtle">
          {filtered ? (
            <p>No roles match.</p>
          ) : (
            <div className="flex flex-col items-center gap-4">
              <p>No roles yet. Create one to start adding candidates.</p>
              {emptyAction}
            </div>
          )}
        </div>
      ) : null}
    </div>
  );
}
