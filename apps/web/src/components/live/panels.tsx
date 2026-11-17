"use client";

import { motion } from "motion/react";
import { useEffect, useRef, type ReactNode } from "react";
import { Avatar } from "../marketing/animated/kit";
import { Icon, type IconName } from "../icons";
import { cx } from "../ui";
import { Panel, PanelHeader, Pill, type Tone } from "../app/kit";

/**
 * Live panels shared by the desktop live window and the browser practice page (spec 06 D30:
 * one UI, the dashboard's). Preview build on demo data; spec 06 tasks 12–13 move these into
 * `packages/ui/src/live/` and connect them to the realtime socket.
 */

export type Speaker = "interviewer" | "candidate";
export type Line = {
  id: string;
  speaker: Speaker;
  name: string;
  at: string;
  text: string;
  live?: boolean;
};
export type SourceChip = { label: string };
export type Suggestion = {
  id: string;
  kind: "gap" | "claim" | "plan" | "clash";
  question: string;
  why: string;
  sources: SourceChip[];
  keyPoints: string[];
  pinned?: boolean;
};
export type CoverageRow = {
  id: string;
  label: string;
  must: boolean;
  state: "covered" | "touched" | "none";
};

const KIND: Record<Suggestion["kind"], { label: string; tone: Tone }> = {
  gap: { label: "Requirement gap", tone: "violet" },
  claim: { label: "Check a claim", tone: "amber" },
  plan: { label: "From your plan", tone: "grey" },
  clash: { label: "Contradiction", tone: "red" },
};

/* ------------------------------------------------------------------------------- status */

export function StatusDot({
  tone,
  pulse = false,
}: {
  tone: "red" | "green" | "amber";
  pulse?: boolean;
}) {
  const c = tone === "red" ? "bg-[#e2483d]" : tone === "green" ? "bg-[#22a35a]" : "bg-[#e3a21a]";
  return (
    <span className="relative flex h-2 w-2">
      {pulse ? (
        <motion.span
          className={cx("absolute inset-0 rounded-full", c)}
          animate={{ scale: [1, 2.2], opacity: [0.5, 0] }}
          transition={{ duration: 1.4, repeat: Infinity, ease: "easeOut" }}
        />
      ) : null}
      <span className={cx("relative h-2 w-2 rounded-full", c)} />
    </span>
  );
}

export function ToolButton({
  icon,
  label,
  active = false,
  className,
}: {
  icon: IconName;
  label: string;
  active?: boolean;
  className?: string;
}) {
  return (
    <button
      type="button"
      className={cx(
        "flex h-9 items-center gap-1.5 rounded-full border px-3 text-[12.5px] transition-colors",
        active
          ? "border-ink bg-ink text-white"
          : "border-line/70 bg-white text-ink hover:bg-surface",
        className,
      )}
    >
      <Icon name={icon} className="h-3.5 w-3.5" />
      {label}
    </button>
  );
}

/** Speech bars: the voice on the line is being heard (no analysis, just a level meter). */
export function Voice({ className }: { className?: string }) {
  return (
    <span aria-hidden="true" className={cx("flex h-4 items-end gap-[3px]", className)}>
      {[0.45, 0.9, 0.6, 1, 0.5].map((h, i) => (
        <motion.span
          key={i}
          className="w-[3px] rounded-full bg-ink"
          animate={{ height: [`${h * 40}%`, `${h * 100}%`, `${h * 55}%`] }}
          transition={{
            duration: 0.8 + i * 0.07,
            repeat: Infinity,
            repeatType: "mirror",
            ease: "easeInOut",
          }}
        />
      ))}
    </span>
  );
}

/* --------------------------------------------------------------------------- transcript */

export function TranscriptPanel({
  lines,
  className,
  footer,
  title = "Transcript",
}: {
  lines: Line[];
  className?: string;
  footer?: ReactNode;
  title?: string;
}) {
  const list = useRef<HTMLOListElement>(null);
  // Follow the conversation: keep the newest line in view.
  useEffect(() => {
    list.current?.scrollTo({ top: list.current.scrollHeight });
  }, [lines.length]);
  return (
    <Panel className={cx("flex min-h-0 flex-col p-5", className)}>
      <PanelHeader
        title={title}
        subtitle="Live · you can fix a line or its speaker"
        action={
          <Pill tone="green" className="shrink-0">
            Live
          </Pill>
        }
      />
      <ol
        ref={list}
        className="mt-4 flex min-h-0 flex-1 flex-col gap-4 overflow-y-auto pr-1 [scrollbar-width:thin]"
      >
        {lines.map((l, i) => (
          <motion.li
            key={l.id}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35, delay: i * 0.04 }}
            className="flex gap-3"
          >
            <Avatar name={l.name} size={30} tone={l.speaker === "candidate" ? 1 : 4} />
            <div className="min-w-0 flex-1">
              <p className="flex items-center gap-2 text-[12px] text-subtle">
                <span className="font-medium text-ink">{l.name}</span>
                <span>{l.speaker === "candidate" ? "Candidate" : "You"}</span>
                <span className="tabular-nums">{l.at}</span>
                {l.live ? <Voice className="ml-1" /> : null}
              </p>
              <p className={cx("mt-1 text-[14px] leading-[1.55] text-ink", l.live && "text-muted")}>
                {l.text}
                {l.live ? (
                  <motion.span
                    className="ml-0.5 inline-block h-3.5 w-[2px] translate-y-0.5 bg-ink"
                    animate={{ opacity: [1, 0] }}
                    transition={{ duration: 0.7, repeat: Infinity }}
                  />
                ) : null}
              </p>
            </div>
          </motion.li>
        ))}
      </ol>
      {footer}
    </Panel>
  );
}

/* --------------------------------------------------------------------------- suggestions */

function SuggestionCard({ s, open, index }: { s: Suggestion; open: boolean; index: number }) {
  const kind = KIND[s.kind];
  return (
    <motion.article
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.4, delay: 0.15 + index * 0.12 }}
      className={cx(
        "rounded-[18px] border bg-white p-4",
        s.kind === "clash" ? "border-[#f6c9c4]" : "border-line/70",
      )}
    >
      <div className="flex items-center justify-between gap-2">
        <Pill tone={kind.tone}>{kind.label}</Pill>
        <div className="flex items-center gap-1">
          {s.pinned ? <span className="text-[11.5px] text-subtle">Pinned</span> : null}
          <button
            type="button"
            className="flex h-7 w-7 items-center justify-center rounded-full text-subtle hover:bg-surface hover:text-ink"
          >
            <Icon name="more" className="h-4 w-4" />
            <span className="sr-only">More</span>
          </button>
        </div>
      </div>
      <p className="mt-3 text-[15px] leading-[1.45] font-medium tracking-[-0.01em] text-ink">
        {s.question}
      </p>
      <p className="mt-1.5 text-[12.5px] leading-[1.5] text-muted">{s.why}</p>
      <div className="mt-2.5 flex flex-wrap gap-1.5">
        {s.sources.map((c) => (
          <span
            key={c.label}
            className="max-w-full truncate rounded-full border border-line bg-white px-2.5 py-1 text-[12px] text-muted"
          >
            {c.label}
          </span>
        ))}
      </div>
      {open && s.keyPoints.length ? (
        <div className="mt-3 rounded-[14px] bg-surface/70 p-3">
          <p className="text-[12px] font-medium text-ink">What a good answer includes</p>
          <ul className="mt-1.5 space-y-1">
            {s.keyPoints.map((k) => (
              <li key={k} className="flex gap-2 text-[12.5px] leading-[1.45] text-muted">
                <Icon name="check" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink" />
                {k}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      <div className="mt-3 flex items-center gap-1.5">
        <button
          type="button"
          className="flex h-8 items-center gap-1.5 rounded-full bg-ink px-3 text-[12.5px] font-medium text-white hover:bg-[#26262c]"
        >
          <Icon name="check" className="h-3.5 w-3.5" />
          Asked
        </button>
        <button
          type="button"
          className="flex h-8 items-center rounded-full border border-line/70 px-3 text-[12.5px] text-ink hover:bg-surface"
        >
          {s.pinned ? "Unpin" : "Pin"}
        </button>
        <button
          type="button"
          className="flex h-8 items-center rounded-full px-3 text-[12.5px] text-subtle hover:bg-surface hover:text-ink"
        >
          Dismiss
        </button>
      </div>
    </motion.article>
  );
}

export function SuggestionsPanel({
  items,
  className,
  compact = false,
}: {
  items: Suggestion[];
  className?: string;
  compact?: boolean;
}) {
  return (
    <Panel className={cx("flex min-h-0 flex-col p-5", className)}>
      <PanelHeader
        title="Suggested next questions"
        subtitle="After the candidate's last answer · checked before you see them"
        action={
          <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-aurora text-white">
            <Icon name="spark" className="h-4 w-4" />
          </span>
        }
      />
      <div className="mt-4 flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto pr-1 [scrollbar-width:thin]">
        {items.map((s, i) => (
          <SuggestionCard key={s.id} s={s} index={i} open={!compact && i === 0} />
        ))}
      </div>
    </Panel>
  );
}

/* ----------------------------------------------------------------------------- coverage */

function CoverageBar({ state }: { state: CoverageRow["state"] }) {
  const w = state === "covered" ? "100%" : state === "touched" ? "45%" : "0%";
  return (
    <span className="block h-1.5 w-full overflow-hidden rounded-full bg-ink/[0.07]">
      <motion.span
        className="block h-full rounded-full bg-ink"
        initial={{ width: 0 }}
        animate={{ width: w }}
        transition={{ duration: 0.9, ease: [0.16, 1, 0.3, 1] }}
      />
    </span>
  );
}

export function CoveragePanel({
  rows,
  remaining,
  className,
}: {
  rows: CoverageRow[];
  remaining?: string;
  className?: string;
}) {
  const covered = rows.filter((r) => r.state === "covered").length;
  const openMust = rows.filter((r) => r.must && r.state !== "covered").length;
  return (
    <Panel className={cx("p-5", className)}>
      <PanelHeader
        title="Coverage"
        subtitle={`${covered} of ${rows.length} covered`}
        action={
          <span className="text-[26px] leading-none font-light tabular-nums">
            {Math.round((covered / rows.length) * 100)}%
          </span>
        }
      />
      <ul className="mt-4 space-y-3.5">
        {rows.map((r) => (
          <li key={r.id}>
            <div className="mb-1.5 flex items-center justify-between gap-2 text-[13px]">
              <span className="flex min-w-0 items-center gap-2">
                <span className="truncate text-ink">{r.label}</span>
                {r.must ? (
                  <span className="shrink-0 rounded-full bg-ink/[0.06] px-1.5 py-0.5 text-[10.5px] text-muted">
                    Must
                  </span>
                ) : null}
              </span>
              <span className="shrink-0 text-[12px] text-subtle">
                {r.state === "covered" ? "Covered" : r.state === "touched" ? "Touched" : "Not yet"}
              </span>
            </div>
            <CoverageBar state={r.state} />
          </li>
        ))}
      </ul>
      {openMust && remaining ? (
        <p className="mt-4 flex items-center gap-2 rounded-[14px] bg-[#fff3df] px-3 py-2 text-[12.5px] text-[#8a5300]">
          <Icon name="clock" className="h-3.5 w-3.5 shrink-0" />
          {openMust} must-have{openMust > 1 ? "s" : ""} not covered · {remaining} left
        </p>
      ) : null}
    </Panel>
  );
}

/* ------------------------------------------------------------------------------ persona */

export function PersonaCard({
  name,
  role,
  seniority,
  background,
  weakSpots,
  className,
}: {
  name: string;
  role: string;
  seniority: string;
  background: string;
  weakSpots: string[];
  className?: string;
}) {
  return (
    <Panel className={cx("p-5", className)}>
      <div className="flex items-center gap-3">
        <Avatar name={name} size={46} tone={1} />
        <div className="min-w-0">
          <p className="truncate text-[16px] font-medium tracking-[-0.01em]">{name}</p>
          <p className="truncate text-[12.5px] text-subtle">
            {seniority} · {role}
          </p>
        </div>
      </div>
      <Pill tone="violet" className="mt-3">
        Simulated candidate
      </Pill>
      <p className="mt-3 text-[13px] leading-[1.55] text-muted">{background}</p>
      <p className="mt-4 text-[12px] font-medium text-ink">Weak spots in this practice</p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {weakSpots.map((w) => (
          <span
            key={w}
            className="rounded-full border border-line/70 bg-white px-2.5 py-1 text-[12px] text-muted"
          >
            {w}
          </span>
        ))}
      </div>
    </Panel>
  );
}
