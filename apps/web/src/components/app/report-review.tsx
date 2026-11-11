"use client";

import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useMemo, useState } from "react";
import {
  type AnswerReview,
  type Candidate,
  LEVEL_LABEL,
  LEVEL_POINTS,
  type Level,
  type Report,
  type Role,
  type Verdict,
} from "@/lib/demo/app-data";
import { Icon } from "../icons";
import { Avatar } from "../marketing/animated/kit";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";
import { Panel, PanelHeader, Pill, type Tone } from "./kit";
import { ScoreRing } from "./score-ring";

const VERDICT: Record<Verdict, { label: string; tone: Tone }> = {
  correct: { label: "Correct", tone: "green" },
  partially_correct: { label: "Partially correct", tone: "amber" },
  incorrect: { label: "Incorrect", tone: "red" },
  unclear: { label: "Unclear", tone: "grey" },
  not_applicable: { label: "Behavioural", tone: "blue" },
};

const LEVELS: Level[] = ["below", "partially_meets", "meets", "exceeds", "not_assessed"];

function compute(ratings: { level: Level | null; weight: number }[], threshold = 0.6) {
  const total = ratings.reduce((a, r) => a + r.weight, 0);
  const assessed = ratings.filter(
    (r): r is { level: Exclude<Level, "not_assessed">; weight: number } =>
      r.level !== null && r.level !== "not_assessed",
  );
  const w = assessed.reduce((a, r) => a + r.weight, 0);
  const coverage = total ? w / total : 0;
  if (!w || coverage < threshold) return { value: null, coverage };
  return {
    value: Math.round(assessed.reduce((a, r) => a + r.weight * LEVEL_POINTS[r.level], 0) / w),
    coverage,
  };
}

/**
 * Post-interview review (spec 03): answer verdicts and proposed ratings are drafts; the
 * interviewer accepts or changes each, the confirmed score updates live, then approves.
 */
export function ReportReview({
  base,
  report,
  candidate: c,
  role,
  answers,
}: {
  base: string;
  report: Report;
  candidate: Candidate;
  role: Role;
  answers: AnswerReview[];
}) {
  const approvedAtStart = report.status === "approved";
  const [confirmed, setConfirmed] = useState<(Level | null)[]>(() =>
    c.ratings.map((r) => (approvedAtStart ? r.level : null)),
  );
  const [verdicts, setVerdicts] = useState<
    { v: Verdict; accepted: boolean; overridden: boolean }[]
  >(() => answers.map((a) => ({ v: a.verdict, accepted: approvedAtStart, overridden: false })));
  const [approved, setApproved] = useState(approvedAtStart);

  const draft = useMemo(() => compute(c.ratings), [c.ratings]);
  const score = useMemo(
    () => compute(c.ratings.map((r, i) => ({ level: confirmed[i] ?? null, weight: r.weight }))),
    [c.ratings, confirmed],
  );
  const done = confirmed.filter((x) => x !== null).length;
  const allConfirmed = done === c.ratings.length;

  return (
    <div className="mx-auto grid max-w-[1280px] grid-cols-[minmax(0,1fr)] gap-4 pb-24 md:pb-0">
      <div className="flex items-center gap-2 text-[13px]">
        <Link
          href={`${base}/reports`}
          className="flex h-9 w-9 items-center justify-center rounded-full border border-line/70 bg-white"
        >
          <Icon name="arrowRight" className="h-4 w-4 rotate-180" />
          <span className="sr-only">Back to reports</span>
        </Link>
        <span className="ml-2 text-subtle">
          <Link href={`${base}/reports`} className="hover:text-ink">
            Reports
          </Link>{" "}
          / <span className="text-ink">{c.name}</span>
        </span>
      </div>

      <Panel className="relative isolate overflow-hidden p-5 sm:p-6">
        <div className="flex items-center gap-4">
          <Avatar name={c.name} size={56} />
          <div className="min-w-0 flex-1">
            <h1 className="text-[22px] leading-tight font-normal tracking-[-0.03em] sm:text-[26px]">
              {c.name}
            </h1>
            <p className="text-[13px] text-muted">
              {role.title} · Interview report · {report.interviewer}
            </p>
          </div>
          <div className="hidden md:block">
            <ApproveAction
              approved={approved}
              ready={allConfirmed}
              onApprove={() => setApproved(true)}
            />
          </div>
        </div>
        <p className="mt-5 max-w-3xl text-[14px] leading-relaxed text-muted">{report.summary}</p>
      </Panel>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          {/* Answer review */}
          <Panel className="p-5 sm:p-6">
            <PanelHeader
              title="Answer review"
              subtitle="Drafted per question with the quote. Accept or change each verdict."
              action={
                <Pill tone="grey" dot={false}>
                  {verdicts.filter((v) => v.accepted).length}/{answers.length} reviewed
                </Pill>
              }
            />
            <ul className="mt-5 grid gap-3">
              {answers.map((a, i) => {
                const st = verdicts[i]!;
                return (
                  <li key={a.question} className="rounded-[20px] bg-white/85 p-4">
                    <div className="flex flex-wrap items-start justify-between gap-3">
                      <p className="max-w-xl text-[14px] font-medium">{a.question}</p>
                      <Pill tone={VERDICT[st.v].tone}>
                        {VERDICT[st.v].label}
                        {st.overridden ? " · changed" : ""}
                      </Pill>
                    </div>
                    <blockquote className="mt-3 border-l-2 border-accent/50 pl-3 text-[13px] leading-relaxed text-muted">
                      &ldquo;{a.quote}&rdquo;
                      <span className="ml-2 text-[11.5px] text-subtle tabular-nums">{a.at}</span>
                    </blockquote>
                    <div className="mt-3 grid gap-2 text-[12.5px] sm:grid-cols-2">
                      {a.right !== "—" ? (
                        <p className="flex gap-2">
                          <Icon name="check" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                          <span className="text-muted">{a.right}</span>
                        </p>
                      ) : null}
                      {a.missing ? (
                        <p className="flex gap-2">
                          <Icon name="close" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />
                          <span className="text-muted">{a.missing}</span>
                        </p>
                      ) : null}
                    </div>
                    {!approved ? (
                      <div className="mt-4 flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() =>
                            setVerdicts((vs) =>
                              vs.map((x, j) => (j === i ? { ...x, accepted: true } : x)),
                            )
                          }
                          className={cx(
                            "flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-colors",
                            st.accepted
                              ? "bg-ink text-white"
                              : "border border-line bg-white hover:bg-surface",
                          )}
                        >
                          <Icon name="check" className="h-3.5 w-3.5" />
                          {st.accepted ? "Accepted" : "Accept"}
                        </button>
                        <span className="px-1 text-[11.5px] text-subtle">or change to</span>
                        {(Object.keys(VERDICT) as Verdict[])
                          .filter((v) => v !== st.v)
                          .map((v) => (
                            <button
                              key={v}
                              type="button"
                              onClick={() =>
                                setVerdicts((vs) =>
                                  vs.map((x, j) =>
                                    j === i ? { v, accepted: true, overridden: true } : x,
                                  ),
                                )
                              }
                              className="h-8 rounded-full border border-line/70 bg-white/70 px-3 text-[12px] text-muted hover:text-ink"
                            >
                              {VERDICT[v].label}
                            </button>
                          ))}
                      </div>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          </Panel>

          {/* Ratings */}
          <Panel className="p-5 sm:p-6">
            <PanelHeader
              title="Competency ratings"
              subtitle="Proposed with evidence. Only confirmed ratings count towards the score."
              action={
                !approved ? (
                  <button
                    type="button"
                    onClick={() => setConfirmed(c.ratings.map((r) => r.level))}
                    className="h-9 rounded-full border border-line bg-white px-3.5 text-[12.5px] font-medium hover:bg-surface"
                  >
                    Accept all proposals
                  </button>
                ) : null
              }
            />
            <ul className="mt-5 grid gap-3">
              {c.ratings.map((r, i) => {
                const value = confirmed[i];
                return (
                  <li key={r.competency} className="rounded-[20px] bg-white/85 p-4">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p className="text-[14px] font-medium">
                        {r.competency}{" "}
                        <span className="text-[12px] font-normal text-subtle">
                          · weight {r.weight}
                        </span>
                      </p>
                      <p className="text-[12px] text-subtle">
                        Proposed:{" "}
                        <span className="font-medium text-accent-strong">
                          {LEVEL_LABEL[r.level]}
                        </span>
                      </p>
                    </div>
                    <div
                      className="mt-3 flex flex-wrap gap-1.5"
                      role="radiogroup"
                      aria-label={r.competency}
                    >
                      {LEVELS.map((l) => {
                        const on = value === l;
                        return (
                          <button
                            key={l}
                            type="button"
                            role="radio"
                            aria-checked={on}
                            disabled={approved}
                            onClick={() =>
                              setConfirmed((cs) => cs.map((x, j) => (j === i ? l : x)))
                            }
                            className={cx(
                              "relative h-9 rounded-full px-3.5 text-[12.5px] transition-colors disabled:cursor-default",
                              on
                                ? "text-white"
                                : cx(
                                    "border bg-white text-muted hover:text-ink",
                                    l === r.level
                                      ? "border-accent/40 border-dashed"
                                      : "border-line/70",
                                  ),
                            )}
                          >
                            {on ? (
                              <motion.span
                                layoutId={`lvl-${i}`}
                                className="absolute inset-0 rounded-full bg-ink"
                                transition={{ type: "spring", stiffness: 420, damping: 34 }}
                              />
                            ) : null}
                            <span className="relative">{LEVEL_LABEL[l]}</span>
                          </button>
                        );
                      })}
                    </div>
                  </li>
                );
              })}
            </ul>
          </Panel>
        </div>

        {/* Score + checks */}
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 lg:sticky lg:top-[92px]">
          <Panel className="p-5 sm:p-6">
            <PanelHeader
              title="Confirmed score"
              subtitle={`${done} of ${c.ratings.length} ratings confirmed`}
            />
            <div className="mt-5 flex items-center gap-5">
              <ScoreRing key={score.value ?? "none"} value={score.value} size={96} stroke={8} />
              <div className="text-[12.5px] text-muted">
                <p>
                  Coverage{" "}
                  <span className="font-medium text-ink">{Math.round(score.coverage * 100)}%</span>
                </p>
                <p className="mt-0.5">Threshold 60%</p>
                {score.value === null && done > 0 ? (
                  <p className="mt-1 text-warning">Insufficient evidence</p>
                ) : null}
              </div>
            </div>
            {!approved ? (
              <div className="mt-5 flex items-center justify-between rounded-2xl border border-dashed border-accent/30 bg-accent-soft/50 px-4 py-3 text-[12.5px]">
                <span className="text-accent-strong">Draft score from proposals</span>
                <span className="font-medium tabular-nums">{draft.value ?? "—"}</span>
              </div>
            ) : null}
            <p className="mt-3 text-[11.5px] leading-relaxed text-subtle">
              Only you see the draft. Lists and comparisons use the confirmed score.
            </p>
            <ul className="mt-5 space-y-3">
              {c.ratings.map((r, i) => {
                const l = confirmed[i];
                const pts = l && l !== "not_assessed" ? LEVEL_POINTS[l] : null;
                return (
                  <li key={r.competency}>
                    <div className="mb-1.5 flex justify-between text-[12.5px]">
                      <span className="truncate">{r.competency}</span>
                      <span className="text-subtle tabular-nums">{pts ?? "—"}</span>
                    </div>
                    <span className="block h-1.5 overflow-hidden rounded-full bg-ink/[0.07]">
                      <motion.span
                        className="block h-full rounded-full bg-ink"
                        animate={{ width: `${pts ?? 0}%` }}
                        transition={{ duration: 0.6, ease: EASE_OUT }}
                      />
                    </span>
                  </li>
                );
              })}
            </ul>
          </Panel>

          <Panel className="p-5 sm:p-6">
            <PanelHeader title="CV consistency" />
            <ul className="mt-4 space-y-3 text-[12.5px]">
              <li className="flex gap-2.5">
                <Pill tone="green" dot={false}>
                  Supported
                </Pill>
                <span className="text-muted">{c.experience[0]?.points[0]}</span>
              </li>
              <li className="flex gap-2.5">
                <Pill tone="grey" dot={false}>
                  Not discussed
                </Pill>
                <span className="text-muted">
                  {c.skills[c.skills.length - 1]} experience on the CV.
                </span>
              </li>
            </ul>
          </Panel>

          <Panel className="p-5 sm:p-6">
            <PanelHeader title="Open questions for next round" />
            <ul className="mt-4 space-y-2 text-[12.5px] text-muted">
              <li className="flex gap-2">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" />
                How was the incident's root cause found and prevented?
              </li>
              <li className="flex gap-2">
                <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" />
                Trade-offs between read replicas and caching for reporting.
              </li>
            </ul>
          </Panel>
        </div>
      </div>
      {/* Phones: the confirmed score and the approval stay in reach above the tab bar. */}
      <div className="fixed inset-x-3 bottom-[calc(max(12px,env(safe-area-inset-bottom))+78px)] z-30 md:hidden">
        <div className="flex items-center gap-3 rounded-[22px] border border-white bg-white/90 p-2.5 pl-3 backdrop-blur-xl">
          <ScoreRing key={score.value ?? "none"} value={score.value} size={44} stroke={5} />
          <div className="min-w-0 flex-1 text-[12px] leading-tight">
            <p className="font-medium text-ink">Confirmed score</p>
            <p className="mt-0.5 truncate text-subtle">
              {done} of {c.ratings.length} ratings confirmed
              {score.value === null && done > 0 ? " · insufficient evidence" : ""}
            </p>
          </div>
          <ApproveAction
            approved={approved}
            ready={allConfirmed}
            onApprove={() => setApproved(true)}
            compact
          />
        </div>
      </div>
    </div>
  );
}

function ApproveAction({
  approved,
  ready,
  onApprove,
  compact = false,
}: {
  approved: boolean;
  ready: boolean;
  onApprove: () => void;
  compact?: boolean;
}) {
  return (
    <AnimatePresence mode="wait">
      {approved ? (
        <motion.span
          key="ok"
          initial={{ scale: 0.8, opacity: 0 }}
          animate={{ scale: 1, opacity: 1 }}
          className={cx(
            "flex shrink-0 items-center gap-2 rounded-full bg-success-soft font-medium text-success",
            compact ? "h-10 px-3.5 text-[12.5px]" : "h-11 px-4 text-[13px]",
          )}
        >
          <Icon name="check" className="h-4 w-4" /> Approved
        </motion.span>
      ) : (
        <motion.button
          key="approve"
          type="button"
          disabled={!ready}
          onClick={onApprove}
          className={cx(
            "flex shrink-0 items-center gap-2 rounded-full bg-ink font-medium text-white transition-colors hover:bg-[#26262c] disabled:cursor-not-allowed disabled:bg-ink/15 disabled:text-muted",
            compact ? "h-10 px-4 text-[12.5px]" : "h-11 px-5 text-[13px]",
          )}
        >
          {compact ? "Approve" : "Approve report"} <Icon name="check" className="h-4 w-4" />
        </motion.button>
      )}
    </AnimatePresence>
  );
}
