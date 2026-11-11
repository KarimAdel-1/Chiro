"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import {
  CANDIDATES,
  type Candidate,
  roleById,
  scoreOf,
  type Stage,
  stageLabel,
} from "@/lib/demo/app-data";
import { Icon } from "../icons";
import { Avatar } from "../marketing/animated/kit";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";
import { Pill, ScoreChip, StageChip, Tag } from "./kit";
import { ScoreRing } from "./score-ring";

const TABS: { id: "all" | Stage; label: string }[] = [
  { id: "all", label: "All" },
  { id: "applied", label: "New" },
  { id: "screening", label: "Screening" },
  { id: "interview", label: "Interview" },
  { id: "assessment", label: "Assessment" },
  { id: "offer", label: "Offered" },
];

/** Candidates table (designs/ TalentsPro + Sakrome): pill tabs, search, selection, side drawer. */
export function CandidatesTable({ base, role }: { base: string; role?: string }) {
  const [tab, setTab] = useState<(typeof TABS)[number]["id"]>("all");
  const [query, setQuery] = useState("");
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [open, setOpen] = useState<Candidate | null>(null);

  const rows = useMemo(() => {
    const q = query.trim().toLowerCase();
    return CANDIDATES.filter(
      (c) =>
        (tab === "all" || c.stage === tab) &&
        (!role || c.roleId === role) &&
        (!q ||
          c.name.toLowerCase().includes(q) ||
          roleById(c.roleId)!.title.toLowerCase().includes(q)),
    );
  }, [tab, query, role]);

  const allChecked = rows.length > 0 && rows.every((r) => selected.has(r.id));
  const toggle = (id: string) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  return (
    <div className="rounded-[24px] border border-white/90 bg-white/55 p-3 backdrop-blur-xl sm:p-4">
      <div className="flex flex-wrap items-center justify-between gap-3 px-1 pb-3">
        <div
          className="-mx-1 flex w-[calc(100%+0.5rem)] gap-1.5 overflow-x-auto px-1 [scrollbar-width:none] sm:mx-0 sm:w-auto sm:flex-wrap sm:px-0"
          role="tablist"
          aria-label="Stage"
        >
          {TABS.map((t) => (
            <button
              key={t.id}
              type="button"
              role="tab"
              aria-selected={tab === t.id}
              onClick={() => setTab(t.id)}
              className={cx(
                "relative h-10 shrink-0 rounded-full px-4 text-[13px] transition-colors",
                tab === t.id ? "text-white" : "bg-white/80 text-muted hover:text-ink",
              )}
            >
              {tab === t.id ? (
                <motion.span
                  layoutId="cand-tab"
                  className="absolute inset-0 rounded-full bg-ink"
                  transition={{ type: "spring", stiffness: 420, damping: 36 }}
                />
              ) : null}
              <span className="relative">{t.label}</span>
            </button>
          ))}
        </div>
        <div className="flex w-full items-center gap-2 sm:w-auto">
          <label className="flex h-10 w-full items-center gap-2 rounded-full bg-white px-4 sm:w-60">
            <Icon name="search" className="h-4 w-4 text-subtle" />
            <span className="sr-only">Search candidates</span>
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Search by name or role"
              className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-subtle sm:text-[13px]"
            />
          </label>
          <button
            type="button"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-white text-ink"
          >
            <Icon name="filter" className="h-4 w-4" />
            <span className="sr-only">Filters</span>
          </button>
        </div>
      </div>

      {role ? (
        <div className="px-1 pb-3">
          <Link
            href={`${base}/candidates`}
            className="inline-flex items-center gap-1.5 rounded-full bg-accent-soft px-3 py-1.5 text-[12px] text-accent-strong"
          >
            {roleById(role)?.title} <Icon name="close" className="h-3 w-3" />
          </Link>
        </div>
      ) : null}

      {/* Phones: tappable cards instead of a wide table. */}
      <ul className="space-y-2 md:hidden">
        {rows.map((c) => (
          <li key={c.id}>
            <button
              type="button"
              onClick={() => setOpen(c)}
              className="flex w-full items-center gap-3 rounded-[18px] bg-white/80 p-3 text-left transition-colors active:bg-white"
            >
              <Avatar name={c.name} size={42} />
              <span className="min-w-0 flex-1">
                <span className="block truncate text-[14px] font-medium">{c.name}</span>
                <span className="block truncate text-[12px] text-subtle">
                  {roleById(c.roleId)!.title}
                </span>
                <span className="mt-2 flex flex-wrap gap-1.5">
                  <StageChip stage={c.stage} />
                  <ScoreChip score={scoreOf(c)} />
                </span>
              </span>
              <Icon name="chevronDown" className="h-4 w-4 shrink-0 -rotate-90 text-subtle" />
            </button>
          </li>
        ))}
        {rows.length === 0 ? (
          <li className="py-12 text-center text-[13px] text-subtle">No candidates match.</li>
        ) : null}
      </ul>

      <div className="hidden overflow-x-auto rounded-[20px] bg-white/80 md:block">
        <table className="w-full min-w-[820px] text-left text-[13.5px]">
          <thead className="text-[12.5px] text-subtle">
            <tr className="border-b border-line">
              <th className="w-12 py-3.5 pl-5">
                <Check
                  checked={allChecked}
                  onChange={() =>
                    setSelected(allChecked ? new Set() : new Set(rows.map((r) => r.id)))
                  }
                  label="Select all"
                />
              </th>
              <th className="py-3.5 font-normal">Name</th>
              <th className="py-3.5 font-normal">Score</th>
              <th className="py-3.5 font-normal">Applied role</th>
              <th className="py-3.5 font-normal">Stage</th>
              <th className="py-3.5 font-normal">Applied</th>
              <th className="py-3.5 pr-5 text-right font-normal">Actions</th>
            </tr>
          </thead>
          <tbody>
            <AnimatePresence initial={false}>
              {rows.map((c, i) => (
                <motion.tr
                  key={c.id}
                  layout
                  initial={{ opacity: 0, y: 6 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.3, ease: EASE_OUT, delay: i * 0.025 }}
                  onClick={() => setOpen(c)}
                  className={cx(
                    "cursor-pointer border-b border-line/60 transition-colors last:border-0 hover:bg-surface/70",
                    selected.has(c.id) && "bg-accent-soft/50",
                  )}
                >
                  <td className="py-3 pl-5" onClick={(e) => e.stopPropagation()}>
                    <Check
                      checked={selected.has(c.id)}
                      onChange={() => toggle(c.id)}
                      label={`Select ${c.name}`}
                    />
                  </td>
                  <td className="py-3">
                    <div className="flex items-center gap-3">
                      <Avatar name={c.name} size={36} />
                      <div className="min-w-0">
                        <p className="truncate font-medium">{c.name}</p>
                        <p className="truncate text-[11.5px] text-subtle">{c.email}</p>
                      </div>
                    </div>
                  </td>
                  <td className="py-3">
                    <ScoreChip score={scoreOf(c)} />
                  </td>
                  <td className="py-3">{roleById(c.roleId)!.title}</td>
                  <td className="py-3">
                    <StageChip stage={c.stage} />
                  </td>
                  <td className="py-3 text-muted">{c.appliedOn}</td>
                  <td className="py-3 pr-5">
                    <div className="flex justify-end gap-1 text-muted">
                      <Link
                        href={`${base}/candidates/${c.id}`}
                        onClick={(e) => e.stopPropagation()}
                        className="flex h-8 w-8 items-center justify-center rounded-full hover:bg-white hover:text-ink"
                      >
                        <Icon name="doc" className="h-4 w-4" />
                        <span className="sr-only">Open profile</span>
                      </Link>
                      <span className="flex h-8 w-8 items-center justify-center rounded-full">
                        <Icon name="more" className="h-4 w-4" />
                      </span>
                    </div>
                  </td>
                </motion.tr>
              ))}
            </AnimatePresence>
          </tbody>
        </table>
        {rows.length === 0 ? (
          <p className="py-14 text-center text-[13px] text-subtle">No candidates match.</p>
        ) : null}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3 px-2 pt-4 text-[12.5px] text-subtle">
        <span>
          {selected.size ? <span className="text-ink">{selected.size} selected · </span> : null}
          Showing {rows.length} of {CANDIDATES.length} candidates
        </span>
        <div className="flex items-center gap-1">
          {[1, 2, 3].map((p) => (
            <span
              key={p}
              className={cx(
                "flex h-8 w-8 items-center justify-center rounded-full",
                p === 1 ? "bg-ink text-white" : "text-muted",
              )}
            >
              {p}
            </span>
          ))}
        </div>
      </div>

      <CandidateDrawer candidate={open} base={base} onClose={() => setOpen(null)} />
    </div>
  );
}

function Check({
  checked,
  onChange,
  label,
}: {
  checked: boolean;
  onChange: () => void;
  label: string;
}) {
  return (
    <label className="relative flex h-5 w-5 cursor-pointer items-center justify-center">
      <input
        type="checkbox"
        checked={checked}
        onChange={onChange}
        className="peer absolute inset-0 cursor-pointer opacity-0"
        aria-label={label}
      />
      <span
        className={cx(
          "flex h-5 w-5 items-center justify-center rounded-md border transition-colors peer-focus-visible:ring-2 peer-focus-visible:ring-accent",
          checked ? "border-ink bg-ink text-white" : "border-line-strong bg-white",
        )}
      >
        {checked ? <Icon name="check" className="h-3.5 w-3.5" /> : null}
      </span>
    </label>
  );
}

/* ------------------------------------------------------------------ Drawer */

const DRAWER_TABS = ["Overview", "Ratings", "Activity"] as const;

function CandidateDrawer({
  candidate: c,
  base,
  onClose,
}: {
  candidate: Candidate | null;
  base: string;
  onClose: () => void;
}) {
  const [tab, setTab] = useState<(typeof DRAWER_TABS)[number]>("Overview");
  useEffect(() => {
    setTab("Overview");
    if (!c) return;
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    document.addEventListener("keydown", onKey);
    return () => document.removeEventListener("keydown", onKey);
  }, [c, onClose]);

  const [mounted, setMounted] = useState(false);
  useEffect(() => setMounted(true), []);
  const role = c ? roleById(c.roleId)! : null;
  const score = c ? scoreOf(c) : null;
  if (!mounted) return null;

  // Portal: the table sits in a backdrop-filter panel, which would trap position: fixed.
  return createPortal(
    <AnimatePresence>
      {c && role && score ? (
        <>
          <motion.div
            key="scrim"
            className="fixed inset-0 z-50 bg-ink/15 backdrop-blur-[2px]"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            onClick={onClose}
          />
          <motion.aside
            key="drawer"
            role="dialog"
            aria-modal="true"
            aria-label={c.name}
            data-lenis-prevent
            className="fixed inset-y-3 right-3 z-50 flex w-[min(440px,calc(100vw-24px))] flex-col overflow-hidden rounded-[26px] border border-white bg-white"
            initial={{ x: "105%" }}
            animate={{ x: 0 }}
            exit={{ x: "105%" }}
            transition={{ duration: 0.45, ease: EASE_OUT }}
          >
            <div className="flex-1 overflow-y-auto">
              <div className="px-6 pt-6">
                <div className="flex items-start justify-between">
                  <Avatar name={c.name} size={68} />
                  <button
                    type="button"
                    onClick={onClose}
                    className="flex h-9 w-9 items-center justify-center rounded-full border border-line text-muted hover:text-ink"
                  >
                    <Icon name="close" className="h-4 w-4" />
                    <span className="sr-only">Close</span>
                  </button>
                </div>
                <h2 className="mt-4 text-[24px] font-medium tracking-[-0.02em]">{c.name}</h2>
                <div className="mt-3 flex items-center justify-between gap-4">
                  <div className="flex items-center gap-3">
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-accent-soft text-accent">
                      <Icon name="roles" className="h-[18px] w-[18px]" />
                    </span>
                    <div>
                      <p className="text-[13.5px] font-medium">{role.title}</p>
                      <p className="text-[12px] text-accent-strong">{role.team}</p>
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <ScoreRing value={score.value} />
                    <div className="text-[11.5px]">
                      <p className="text-subtle">Score</p>
                      <p className="font-medium">
                        {score.state === "insufficient"
                          ? "Insufficient evidence"
                          : score.state === "awaiting_review"
                            ? "In review"
                            : score.value === null
                              ? "Not scored"
                              : `${Math.round(score.coverage * 100)}% coverage`}
                      </p>
                    </div>
                  </div>
                </div>
              </div>

              <div className="mt-5 flex gap-6 border-b border-line px-6 text-[13px]">
                {DRAWER_TABS.map((t) => (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTab(t)}
                    className={cx(
                      "relative pb-3 transition-colors",
                      tab === t ? "text-ink" : "text-subtle hover:text-ink",
                    )}
                  >
                    {t}
                    {tab === t ? (
                      <motion.span
                        layoutId="drawer-tab"
                        className="absolute inset-x-0 -bottom-px h-0.5 rounded-full bg-accent"
                      />
                    ) : null}
                  </button>
                ))}
              </div>

              <AnimatePresence mode="wait">
                <motion.div
                  key={tab}
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -4 }}
                  transition={{ duration: 0.25, ease: EASE_OUT }}
                  className="space-y-5 px-6 py-5"
                >
                  {tab === "Overview" ? <Overview c={c} /> : null}
                  {tab === "Ratings" ? <Ratings c={c} /> : null}
                  {tab === "Activity" ? <Activity c={c} /> : null}
                </motion.div>
              </AnimatePresence>
            </div>

            <div className="grid grid-cols-2 gap-2 border-t border-line p-4">
              <Link
                href={`${base}/interviews`}
                className="flex h-11 items-center justify-center gap-2 rounded-full border border-line text-[13px] font-medium hover:bg-surface"
              >
                <Icon name="calendar" className="h-4 w-4" /> Schedule
              </Link>
              <Link
                href={`${base}/candidates/${c.id}`}
                className="flex h-11 items-center justify-center gap-2 rounded-full bg-ink text-[13px] font-medium text-white hover:bg-[#26262c]"
              >
                Full profile <Icon name="arrowRight" className="h-4 w-4" />
              </Link>
            </div>
          </motion.aside>
        </>
      ) : null}
    </AnimatePresence>,
    document.body,
  );
}

function Overview({ c }: { c: Candidate }) {
  return (
    <>
      <div className="grid grid-cols-[1.3fr_1fr] gap-4 rounded-2xl border border-line p-4 text-[12.5px]">
        <ul className="space-y-2.5 text-muted">
          <li className="flex items-center gap-2">
            <Icon name="roles" className="h-4 w-4" /> {c.experienceYears} years experience
          </li>
          <li className="flex items-center gap-2">
            <Icon name="globe" className="h-4 w-4" /> {c.location}
          </li>
          <li className="flex items-center gap-2">
            <Icon name="clock" className="h-4 w-4" /> {c.availability}
          </li>
          <li className="flex min-w-0 items-center gap-2">
            <Icon name="doc" className="h-4 w-4 shrink-0" />
            <span className="truncate">{c.email}</span>
          </li>
        </ul>
        <dl className="space-y-3 border-l border-line pl-4">
          <div>
            <dt className="text-subtle">Source</dt>
            <dd className="mt-0.5 font-medium">{c.source}</dd>
          </div>
          <div>
            <dt className="text-subtle">Applied</dt>
            <dd className="mt-0.5 font-medium">{c.appliedOn}</dd>
          </div>
        </dl>
      </div>
      <div>
        <p className="text-[13px] font-medium">Skills</p>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {c.skills.map((s) => (
            <Tag key={s}>{s}</Tag>
          ))}
        </div>
      </div>
      <div className="rounded-2xl bg-accent-soft/70 p-4">
        <p className="flex items-center gap-2 text-[13px] font-medium text-accent-strong">
          <Icon name="spark" className="h-4 w-4" /> CV summary
        </p>
        <p className="mt-2 text-[12.5px] leading-relaxed text-muted">{c.summary}</p>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-2xl border border-line p-4">
          <p className="text-[12.5px] text-subtle">Current stage</p>
          <div className="mt-3">
            <StageChip stage={c.stage} />
          </div>
        </div>
        <div className="rounded-2xl border border-line p-4">
          <p className="text-[12.5px] text-subtle">Next interview</p>
          <p className="mt-3 flex items-center gap-2 text-[12.5px] font-medium">
            <Icon name="calendar" className="h-4 w-4 text-subtle" />
            {c.nextInterview ?? "Not scheduled"}
          </p>
        </div>
      </div>
    </>
  );
}

function Ratings({ c }: { c: Candidate }) {
  if (!c.ratings.length)
    return (
      <p className="rounded-2xl border border-dashed border-line p-6 text-center text-[13px] text-subtle">
        No ratings yet. They appear after the first interview, once a person confirms them.
      </p>
    );
  return (
    <ul className="space-y-3">
      {c.ratings.map((r) => (
        <li key={r.competency} className="rounded-2xl border border-line p-3.5">
          <div className="flex items-center justify-between gap-3 text-[13px]">
            <span className="font-medium">{r.competency}</span>
            <Pill
              tone={
                r.level === "exceeds"
                  ? "green"
                  : r.level === "meets"
                    ? "green"
                    : r.level === "partially_meets"
                      ? "amber"
                      : r.level === "below"
                        ? "red"
                        : "grey"
              }
              dot={false}
            >
              {r.level === "not_assessed" ? "Not assessed" : r.level.replace("_", " ")}
            </Pill>
          </div>
          <p className="mt-1 text-[11.5px] text-subtle">Weight {r.weight}</p>
        </li>
      ))}
    </ul>
  );
}

function Activity({ c }: { c: Candidate }) {
  const items = [
    { t: `Moved to ${stageLabel(c.stage)}`, d: c.stageSince },
    { t: "CV facts checked by recruiter", d: c.appliedOn.replace(/, \d{4}/, "") },
    { t: `Applied via ${c.source}`, d: c.appliedOn.replace(/, \d{4}/, "") },
  ];
  return (
    <ol className="relative space-y-5 pl-5 before:absolute before:top-1 before:bottom-1 before:left-[5px] before:w-px before:bg-line">
      {items.map((i) => (
        <li key={i.t} className="relative text-[13px]">
          <span className="absolute top-1.5 -left-5 h-[11px] w-[11px] rounded-full border-2 border-white bg-accent" />
          <p className="font-medium">{i.t}</p>
          <p className="text-[11.5px] text-subtle">{i.d}</p>
        </li>
      ))}
    </ol>
  );
}
