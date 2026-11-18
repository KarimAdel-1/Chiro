"use client";

import { LEVEL_POINTS, RATING_LABELS, RATING_LEVELS, type RatingLevel } from "@ii/shared";
import type { AnswerVerdict, ReportItem, ReportSections } from "@ii/validation";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { api } from "@/lib/api-client";
import {
  ASSESSMENT_FAILURES,
  type AssessmentPayload,
  type AssessmentView,
  type RatingView,
} from "@/lib/views/assessments";
import { Icon } from "../icons";
import { Avatar } from "../marketing/animated/kit";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";
import { Panel, PanelHeader, Pill, type Tone } from "./kit";
import { ScoreRing } from "./score-ring";

/**
 * The post-interview review (spec 03 task 6.2, Req 2–8): answer verdicts and proposed ratings are
 * drafts; the interviewer accepts or changes each (a change needs a reason), the confirmed score
 * updates from confirmed ratings only, and the report is approved once every rating is confirmed.
 * Hiring managers get the read-only view of the approved report (D7).
 */

const VERDICT: Record<AnswerVerdict, { label: string; tone: Tone }> = {
  correct: { label: "Correct", tone: "green" },
  partially_correct: { label: "Partially correct", tone: "amber" },
  incorrect: { label: "Incorrect", tone: "red" },
  unclear: { label: "Unclear", tone: "grey" },
  not_applicable: { label: "Not applicable", tone: "blue" },
};

const SOURCE: Record<string, string> = {
  bank: "Key points from your question bank",
  plan: "Key points from the interview plan",
  suggestion: "Key points from the live suggestion",
  rubric: "Judged against the role's requirements",
};

const POLICY: Record<string, { label: string; tone: Tone }> = {
  met: { label: "Met", tone: "green" },
  not_met: { label: "Not met", tone: "red" },
  unknown: { label: "Unknown", tone: "grey" },
};

const CV: Record<string, { label: string; tone: Tone }> = {
  supported: { label: "Supported", tone: "green" },
  contradicted: { label: "To clarify", tone: "amber" },
  not_discussed: { label: "Not discussed", tone: "grey" },
};

const mmss = (ms: number | null) => {
  if (ms === null) return "";
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

export type ReviewHeader = {
  candidateName: string;
  roleTitle: string;
  roundLabel: string | null;
  backHref: string;
  backLabel: string;
  /** The interview page, where quotes open in the transcript. */
  transcriptHref: string | null;
};

export function AssessmentReview({
  workspaceId,
  sessionId,
  header,
  initial,
}: {
  workspaceId: string;
  sessionId: string;
  header: ReviewHeader;
  initial: AssessmentPayload;
}) {
  const [payload, setPayload] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [confirmRerun, setConfirmRerun] = useState(false);
  const a = payload.assessment;
  const running = payload.state === "queued" || payload.state === "running";

  const refresh = useCallback(async () => {
    const res = await api<AssessmentPayload>(
      `/workspaces/${workspaceId}/sessions/${sessionId}/assessment`,
    );
    if (res.ok) setPayload(res.data);
  }, [workspaceId, sessionId]);

  // While the analysis runs, check every few seconds (Req 11.2).
  useEffect(() => {
    if (!running) return;
    const t = setInterval(() => void refresh(), 3_000);
    return () => clearInterval(t);
  }, [running, refresh]);

  async function act(path: string, method: string, body?: unknown) {
    setBusy(true);
    setError(null);
    const res = await api<AssessmentPayload>(`/workspaces/${workspaceId}${path}`, { method, body });
    setBusy(false);
    if (!res.ok) {
      setError(res.error.message);
      if (res.error.code === "REPORT_STALE" || res.error.code === "CONFLICT") void refresh();
      return null;
    }
    setPayload(res.data);
    return res.data;
  }

  async function start(discardReview = false) {
    setBusy(true);
    setError(null);
    const res = await api<AssessmentPayload>(
      `/workspaces/${workspaceId}/sessions/${sessionId}/assessment`,
      {
        method: "POST",
        body: discardReview ? { discardReview: true } : {},
      },
    );
    setBusy(false);
    if (!res.ok) {
      if (res.error.code === "ASSESSMENT_REVIEWED") setConfirmRerun(true);
      else setError(res.error.message);
      return;
    }
    setConfirmRerun(false);
    setPayload(res.data);
  }

  const review = a?.mode === "review";
  const approved = a?.report?.status === "approved";
  const editable = review && a.status !== "superseded";
  const ratings = a?.ratings ?? [];
  const confirmedCount = ratings.filter((r) => r.confirmed !== null).length;
  const allConfirmed = ratings.length > 0 && confirmedCount === ratings.length;
  const unopened = ratings.filter((r) => !r.opened).length;

  return (
    <div className="mx-auto grid max-w-[1280px] grid-cols-[minmax(0,1fr)] gap-4 pb-24 md:pb-0">
      <div className="flex items-center gap-2 text-[13px]">
        <Link
          href={header.backHref}
          className="flex h-9 w-9 items-center justify-center rounded-full border border-line/70 bg-white"
        >
          <Icon name="arrowRight" className="h-4 w-4 rotate-180" />
          <span className="sr-only">Back to {header.backLabel}</span>
        </Link>
        <span className="ml-2 text-subtle">
          <Link href={header.backHref} className="hover:text-ink">
            {header.backLabel}
          </Link>{" "}
          / <span className="text-ink">Review</span>
        </span>
      </div>

      <Panel className="relative isolate overflow-hidden p-5 sm:p-6">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar name={header.candidateName} size={56} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-[22px] leading-tight font-normal tracking-[-0.03em] sm:text-[26px]">
                {header.candidateName}
              </h1>
              {a?.practice ? <Pill tone="violet">Practice · Simulated candidate</Pill> : null}
              {a ? (
                <Pill
                  tone={approved ? "green" : a.report?.status === "needs_review" ? "amber" : "grey"}
                >
                  {approved
                    ? "Approved"
                    : a.report?.status === "needs_review"
                      ? "Needs review"
                      : "Draft"}
                </Pill>
              ) : null}
            </div>
            <p className="text-[13px] text-muted">
              {header.roleTitle}
              {header.roundLabel ? ` · ${header.roundLabel}` : ""} · Interview review
            </p>
          </div>
          {a && approved && !a.practice && a.interviewId ? (
            <a
              href={`/api/v1/workspaces/${workspaceId}/interviews/${a.interviewId}/report-pdf`}
              download
              className="flex h-11 items-center gap-2 rounded-full border border-line bg-white px-4 text-[13px] font-medium hover:bg-surface"
            >
              <Icon name="arrowRight" className="h-4 w-4 rotate-90" />
              Download PDF
            </a>
          ) : null}
          {a && review ? (
            <div className="hidden md:flex md:items-center md:gap-2">
              {payload.canStart ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void start(false)}
                  className="h-11 rounded-full border border-line bg-white px-4 text-[13px] font-medium hover:bg-surface"
                >
                  Re-run analysis
                </button>
              ) : null}
              {!a.practice ? (
                <ApproveAction
                  approved={approved}
                  ready={allConfirmed && !busy}
                  onApprove={() =>
                    void act(`/assessments/${a.id}/report/approve`, "POST", {
                      revision: a.report!.revision,
                    })
                  }
                />
              ) : null}
            </div>
          ) : null}
        </div>
        {a?.report?.sections.summary ? (
          <p className="mt-5 max-w-3xl text-[14px] leading-relaxed text-muted">
            {a.report.sections.summary}
          </p>
        ) : null}
        {a && !approved && review ? (
          <p className="mt-3 text-[11.5px] text-subtle">
            Drafted by AI. Every verdict, rating and sentence is a suggestion until you confirm it.
          </p>
        ) : null}
        <AnimatePresence>
          {confirmRerun ? (
            <motion.div
              initial={{ opacity: 0, y: -6 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0 }}
              className="mt-4 flex flex-wrap items-center gap-3 rounded-2xl bg-[#fff3df] px-4 py-3 text-[13px] text-[#8a5300]"
              role="alert"
            >
              Re-running replaces this review, including your changes.
              <button
                type="button"
                onClick={() => void start(true)}
                className="h-9 rounded-full bg-ink px-4 font-medium text-white"
              >
                Discard my review and re-run
              </button>
              <button
                type="button"
                onClick={() => setConfirmRerun(false)}
                className="h-9 px-2 underline"
              >
                Keep my review
              </button>
            </motion.div>
          ) : null}
        </AnimatePresence>
        {error ? (
          <p className="mt-4 text-[13px] text-danger" role="alert">
            {error}
          </p>
        ) : null}
      </Panel>

      {!a ? (
        <StatePanel payload={payload} busy={busy} onStart={() => void start(false)} />
      ) : (
        <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-[minmax(0,1fr)_360px]">
          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
            {running ? (
              <Panel className="p-4 text-[13px] text-muted">
                A new analysis is running; this review stays until it finishes.
              </Panel>
            ) : null}
            <AnswersPanel
              a={a}
              editable={editable && !approved}
              transcriptHref={header.transcriptHref}
              onVerdict={(id, v) =>
                void act(`/assessments/${a.id}/answers/${id}`, "PATCH", { verdict: v })
              }
            />
            <RatingsPanel
              a={a}
              editable={editable && !approved}
              unopened={unopened}
              busy={busy}
              onOpen={(r) => {
                if (!r.opened && editable)
                  void api(`/workspaces/${workspaceId}/assessments/${a.id}/ratings/${r.id}/open`, {
                    method: "POST",
                  }).then(() =>
                    setPayload((p) =>
                      p.assessment
                        ? {
                            ...p,
                            assessment: {
                              ...p.assessment,
                              ratings: p.assessment.ratings.map((x) =>
                                x.id === r.id ? { ...x, opened: true } : x,
                              ),
                            },
                          }
                        : p,
                    ),
                  );
              }}
              onConfirm={(r, level, reason) =>
                act(
                  `/assessments/${a.id}/ratings/${r.id}`,
                  "PATCH",
                  reason ? { level, reason } : { level },
                )
              }
              onAcceptAll={() => void act(`/assessments/${a.id}/ratings/accept-all`, "POST")}
            />
            <ReportPanel
              a={a}
              editable={editable}
              busy={busy}
              onSave={(sections) =>
                act(`/assessments/${a.id}/report`, "PUT", {
                  sections,
                  revision: a.report!.revision,
                })
              }
            />
          </div>

          <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4 lg:sticky lg:top-[92px]">
            <ScorePanel a={a} confirmedCount={confirmedCount} />
            <PolicyPanel
              a={a}
              editable={editable && !approved}
              onSet={(id, result) =>
                void act(`/assessments/${a.id}/policy-checks/${id}`, "PATCH", { result })
              }
            />
            <CvPanel a={a} />
            {a.clarify.length ? (
              <Panel className="p-5 sm:p-6">
                <PanelHeader
                  title="Points to clarify"
                  subtitle="For the next round, both sides quoted."
                />
                <ul className="mt-4 space-y-2.5 text-[12.5px] leading-relaxed text-muted">
                  {a.clarify.map((c, i) => (
                    <li key={i} className="flex gap-2">
                      <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent" />
                      {c.text}
                    </li>
                  ))}
                </ul>
              </Panel>
            ) : null}
            <Panel className="p-5 sm:p-6">
              <PanelHeader title="About this review" />
              <ul className="mt-3 space-y-1.5 text-[12.5px] text-muted">
                {a.consent ? (
                  <li>
                    Consent:{" "}
                    {a.consent.consentMode === "explicit_agreement"
                      ? "the candidate agreed"
                      : "the candidate was told"}
                    {a.consent.noticeVersion ? `, notice version ${a.consent.noticeVersion}` : ""}.
                  </li>
                ) : null}
                <li>Policy version {a.policyVersion}.</li>
                {a.limitations.map((l) => (
                  <li key={l}>{l}</li>
                ))}
                {review && Object.keys(a.counts).length ? (
                  <li className="text-subtle">
                    Left out by the checks:{" "}
                    {Object.entries(a.counts)
                      .map(([k, n]) => `${n} ${k.toLowerCase().replaceAll("_", " ")}`)
                      .join(", ")}
                    .
                  </li>
                ) : null}
              </ul>
            </Panel>
          </div>
        </div>
      )}

      {a && review && !a.practice ? (
        <div className="fixed inset-x-3 bottom-[calc(max(12px,env(safe-area-inset-bottom))+78px)] z-30 md:hidden">
          <div className="flex items-center gap-3 rounded-[22px] border border-white bg-white/90 p-2.5 pl-3 backdrop-blur-xl">
            <ScoreRing
              key={a.scores.confirmed?.score ?? "none"}
              value={a.scores.confirmed?.score ?? null}
              size={44}
              stroke={5}
            />
            <div className="min-w-0 flex-1 text-[12px] leading-tight">
              <p className="font-medium text-ink">Confirmed score</p>
              <p className="mt-0.5 truncate text-subtle">
                {confirmedCount} of {ratings.length} ratings confirmed
              </p>
            </div>
            <ApproveAction
              approved={approved}
              ready={allConfirmed && !busy}
              onApprove={() =>
                void act(`/assessments/${a.id}/report/approve`, "POST", {
                  revision: a.report!.revision,
                })
              }
              compact
            />
          </div>
        </div>
      ) : null}
    </div>
  );
}

function StatePanel({
  payload,
  busy,
  onStart,
}: {
  payload: AssessmentPayload;
  busy: boolean;
  onStart: () => void;
}) {
  const s = payload.state;
  return (
    <Panel className="p-6 sm:p-8">
      {s === "queued" || s === "running" ? (
        <div className="flex items-center gap-3 text-[14px]">
          <motion.span
            className="h-4 w-4 rounded-full border-2 border-ink/20 border-t-ink"
            animate={{ rotate: 360 }}
            transition={{ repeat: Infinity, duration: 0.9, ease: "linear" }}
          />
          Analysing the interview. This usually takes a minute.
        </div>
      ) : s === "failed" ? (
        <div className="grid gap-3 text-[14px]">
          <p>
            The analysis didn't finish.{" "}
            {ASSESSMENT_FAILURES[payload.errorCode ?? ""] ?? "Try again."}
          </p>
          {payload.canStart ? (
            <button
              type="button"
              disabled={busy}
              onClick={onStart}
              className="h-10 w-fit rounded-full bg-ink px-5 text-[13px] font-medium text-white"
            >
              Try again
            </button>
          ) : null}
        </div>
      ) : s === "none" ? (
        <div className="grid gap-3 text-[14px]">
          <p>No analysis yet.</p>
          {payload.canStart ? (
            <button
              type="button"
              disabled={busy}
              onClick={onStart}
              className="h-10 w-fit rounded-full bg-ink px-5 text-[13px] font-medium text-white"
            >
              Run analysis
            </button>
          ) : (
            <p className="text-[13px] text-subtle">
              It starts on its own when the interview has synced.
            </p>
          )}
        </div>
      ) : (
        <p className="text-[14px] text-muted">
          The report appears here once the interviewer approves it.
        </p>
      )}
    </Panel>
  );
}

function AnswersPanel({
  a,
  editable,
  transcriptHref,
  onVerdict,
}: {
  a: AssessmentView;
  editable: boolean;
  transcriptHref: string | null;
  onVerdict: (id: string, v: AnswerVerdict | null) => void;
}) {
  const reviewed = a.answers.filter((x) => x.human).length;
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader
        title="Answer review"
        subtitle="Drafted per question with the quote. Accept or change each verdict."
        action={
          <Pill tone="grey" dot={false}>
            {reviewed}/{a.answers.length} reviewed
          </Pill>
        }
      />
      {a.answers.length === 0 ? (
        <p className="mt-4 text-[13px] text-subtle">No question and answer pairs were found.</p>
      ) : null}
      <ul className="mt-5 grid gap-3">
        {a.answers.map((x) => (
          <li key={x.id} className="rounded-[20px] bg-white/85 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <p className="max-w-xl text-[14px] font-medium">{x.question}</p>
              <Pill tone={VERDICT[x.verdict].tone}>
                {x.failed && !x.human ? "Not evaluated" : VERDICT[x.verdict].label}
                {x.human && x.ai && x.human.verdict !== x.ai.verdict ? " · changed" : ""}
              </Pill>
            </div>
            {x.quote ? (
              <blockquote className="mt-3 border-l-2 border-accent/50 pl-3 text-[13px] leading-relaxed text-muted">
                &ldquo;{x.quote}&rdquo;
                {transcriptHref ? (
                  <Link
                    href={`${transcriptHref}#session`}
                    className="ml-2 text-[11.5px] text-subtle tabular-nums hover:text-ink"
                  >
                    {mmss(x.atMs)}
                  </Link>
                ) : (
                  <span className="ml-2 text-[11.5px] text-subtle tabular-nums">
                    {mmss(x.atMs)}
                  </span>
                )}
              </blockquote>
            ) : null}
            {x.ai ? (
              <div className="mt-3 grid gap-2 text-[12.5px] sm:grid-cols-2">
                {x.ai.right ? (
                  <p className="flex gap-2">
                    <Icon name="check" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-success" />
                    <span className="text-muted">{x.ai.right}</span>
                  </p>
                ) : null}
                {x.ai.missing ? (
                  <p className="flex gap-2">
                    <Icon name="close" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-danger" />
                    <span className="text-muted">{x.ai.missing}</span>
                  </p>
                ) : null}
              </div>
            ) : null}
            <p className="mt-2 text-[11.5px] text-subtle">
              {SOURCE[x.keyPointSource]}
              {x.ai ? ` · confidence ${x.ai.confidence}` : ""}
              {x.human?.by ? ` · reviewed by ${x.human.by}` : ""}
            </p>
            {editable && x.ai ? (
              <div className="mt-3 flex flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => onVerdict(x.id, x.ai!.verdict)}
                  className={cx(
                    "flex h-8 items-center gap-1.5 rounded-full px-3 text-[12px] font-medium transition-colors",
                    x.human?.verdict === x.ai.verdict
                      ? "bg-ink text-white"
                      : "border border-line bg-white hover:bg-surface",
                  )}
                >
                  <Icon name="check" className="h-3.5 w-3.5" />
                  {x.human?.verdict === x.ai.verdict ? "Accepted" : "Accept"}
                </button>
                <span className="px-1 text-[11.5px] text-subtle">or change to</span>
                {(Object.keys(VERDICT) as AnswerVerdict[])
                  .filter((v) => v !== x.verdict)
                  .map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => onVerdict(x.id, v)}
                      className="h-8 rounded-full border border-line/70 bg-white/70 px-3 text-[12px] text-muted hover:text-ink"
                    >
                      {VERDICT[v].label}
                    </button>
                  ))}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function RatingsPanel({
  a,
  editable,
  unopened,
  busy,
  onOpen,
  onConfirm,
  onAcceptAll,
}: {
  a: AssessmentView;
  editable: boolean;
  unopened: number;
  busy: boolean;
  onOpen: (r: RatingView) => void;
  onConfirm: (r: RatingView, level: RatingLevel, reason?: string) => Promise<unknown>;
  onAcceptAll: () => void;
}) {
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader
        title="Competency ratings"
        subtitle="Proposed with quotes and the matched rubric anchor. Only confirmed ratings count."
        action={
          editable && a.ratings.some((r) => r.confirmed === null) ? (
            <button
              type="button"
              disabled={unopened > 0 || busy}
              onClick={onAcceptAll}
              title={unopened ? `Open each rating first (${unopened} left)` : undefined}
              className="h-9 rounded-full border border-line bg-white px-3.5 text-[12.5px] font-medium hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60"
            >
              {unopened ? `Open each rating first (${unopened} left)` : "Accept all proposals"}
            </button>
          ) : null
        }
      />
      <ul className="mt-5 grid gap-3">
        {a.ratings.map((r) => (
          <RatingCard
            key={r.id}
            r={r}
            editable={editable}
            busy={busy}
            onOpen={onOpen}
            onConfirm={onConfirm}
          />
        ))}
      </ul>
    </Panel>
  );
}

function RatingCard({
  r,
  editable,
  busy,
  onOpen,
  onConfirm,
}: {
  r: RatingView;
  editable: boolean;
  busy: boolean;
  onOpen: (r: RatingView) => void;
  onConfirm: (r: RatingView, level: RatingLevel, reason?: string) => Promise<unknown>;
}) {
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState<RatingLevel | null>(null);
  const [reason, setReason] = useState("");
  const value = r.confirmed;
  const choose = async (l: RatingLevel) => {
    if (!open) {
      setOpen(true);
      onOpen(r);
    }
    if (r.proposed !== null && l !== r.proposed) {
      setPending(l);
      return;
    }
    setPending(null);
    await onConfirm(r, l);
  };
  return (
    <li className="rounded-[20px] bg-white/85 p-4">
      <button
        type="button"
        aria-expanded={open}
        onClick={() => {
          setOpen((o) => !o);
          onOpen(r);
        }}
        className="flex w-full flex-wrap items-center justify-between gap-2 text-left"
      >
        <span className="text-[14px] font-medium">
          {r.label} <span className="text-[12px] font-normal text-subtle">· weight {r.weight}</span>
        </span>
        <span className="text-[12px] text-subtle">
          {r.proposed ? (
            <>
              Proposed:{" "}
              <span className="font-medium text-accent-strong">{RATING_LABELS[r.proposed]}</span>
            </>
          ) : null}
          {r.failed ? " · analysis failed" : ""}
          {!r.opened && editable ? " · not opened yet" : ""}
        </span>
      </button>
      <AnimatePresence initial={false}>
        {open ? (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: "auto", opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            transition={{ duration: 0.3, ease: EASE_OUT }}
            className="overflow-hidden"
          >
            {r.rationale ? (
              <p className="mt-3 text-[13px] leading-relaxed text-muted">{r.rationale}</p>
            ) : null}
            {r.anchorText ? (
              <p className="mt-2 rounded-xl bg-surface/70 px-3 py-2 text-[12px] text-muted">
                Rubric anchor ({RATING_LABELS[r.anchorLevel as RatingLevel] ?? r.anchorLevel}):{" "}
                {r.anchorText}
              </p>
            ) : null}
            {r.evidence.length ? (
              <ul className="mt-3 space-y-1.5 text-[12.5px]">
                {r.evidence.map((e, i) => (
                  <li key={i} className="flex gap-2">
                    <Icon
                      name={e.supports ? "check" : "close"}
                      className={cx(
                        "mt-0.5 h-3.5 w-3.5 shrink-0",
                        e.supports ? "text-success" : "text-danger",
                      )}
                    />
                    <span className="text-muted">
                      &ldquo;{e.evidence.quote}&rdquo;
                      {e.evidence.kind === "transcript" ? (
                        <span className="ml-1.5 text-[11px] text-subtle tabular-nums">
                          {mmss(e.evidence.atMs)}
                        </span>
                      ) : null}
                      <span className="sr-only">{e.supports ? " supports" : " contradicts"}</span>
                    </span>
                  </li>
                ))}
              </ul>
            ) : null}
            {r.limitations.length ? (
              <ul className="mt-2 space-y-1 text-[11.5px] text-subtle">
                {r.limitations.map((l) => (
                  <li key={l}>{l}</li>
                ))}
              </ul>
            ) : null}
          </motion.div>
        ) : null}
      </AnimatePresence>
      <div className="mt-3 flex flex-wrap gap-1.5" role="radiogroup" aria-label={r.label}>
        {RATING_LEVELS.map((l) => {
          const on = (pending ?? value) === l;
          return (
            <button
              key={l}
              type="button"
              role="radio"
              aria-checked={on}
              disabled={!editable || busy}
              onClick={() => void choose(l)}
              className={cx(
                "relative h-9 rounded-full px-3.5 text-[12.5px] transition-colors disabled:cursor-default",
                on
                  ? "text-white"
                  : cx(
                      "border bg-white text-muted hover:text-ink",
                      l === r.proposed ? "border-dashed border-accent/40" : "border-line/70",
                    ),
              )}
            >
              {on ? (
                <motion.span
                  layoutId={`lvl-${r.id}`}
                  className="absolute inset-0 rounded-full bg-ink"
                  transition={{ type: "spring", stiffness: 420, damping: 34 }}
                />
              ) : null}
              <span className="relative">{RATING_LABELS[l]}</span>
            </button>
          );
        })}
      </div>
      {pending ? (
        <form
          className="mt-3 grid gap-2"
          onSubmit={async (e) => {
            e.preventDefault();
            if (reason.trim().length < 3) return;
            await onConfirm(r, pending, reason.trim());
            setPending(null);
            setReason("");
          }}
        >
          <label className="text-[12px] font-medium" htmlFor={`reason-${r.id}`}>
            Why {RATING_LABELS[pending]} instead of {RATING_LABELS[r.proposed!]}?
          </label>
          <textarea
            id={`reason-${r.id}`}
            rows={2}
            maxLength={500}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[13px] focus:ring-2 focus:ring-accent/30 focus:outline-none"
          />
          <span className="flex gap-2">
            <button
              type="submit"
              disabled={reason.trim().length < 3 || busy}
              className="h-9 rounded-full bg-ink px-4 text-[12.5px] font-medium text-white disabled:opacity-60"
            >
              Confirm {RATING_LABELS[pending]}
            </button>
            <button
              type="button"
              onClick={() => setPending(null)}
              className="h-9 px-2 text-[12.5px] text-subtle"
            >
              Cancel
            </button>
          </span>
        </form>
      ) : null}
      {value && r.changeReason ? (
        <p className="mt-2 text-[11.5px] text-subtle">Changed: {r.changeReason}</p>
      ) : null}
    </li>
  );
}

function ScorePanel({ a, confirmedCount }: { a: AssessmentView; confirmedCount: number }) {
  const c = a.scores.confirmed;
  const d = a.scores.draft;
  const threshold = Math.round((c?.coverageThreshold ?? d?.coverageThreshold ?? 0.6) * 100);
  const lines = a.ratings.map((r) => {
    const l = r.confirmed;
    return { id: r.id, label: r.label, points: l && l !== "not_assessed" ? LEVEL_POINTS[l] : null };
  });
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader
        title="Confirmed score"
        subtitle={`${confirmedCount} of ${a.ratings.length} ratings confirmed`}
      />
      <div className="mt-5 flex items-center gap-5">
        <ScoreRing key={c?.score ?? "none"} value={c?.score ?? null} size={96} stroke={8} />
        <div className="text-[12.5px] text-muted">
          <p>
            Coverage{" "}
            <span className="font-medium text-ink">{Math.round((c?.coverage ?? 0) * 100)}%</span>
          </p>
          <p className="mt-0.5">Needed {threshold}%</p>
          {c && c.score === null ? (
            <p className="mt-1 text-warning">Insufficient evidence</p>
          ) : null}
        </div>
      </div>
      {c?.knockOutFlags.length ? (
        <ul className="mt-4 space-y-1.5">
          {c.knockOutFlags.map((f) => (
            <li key={f.id} className="flex items-center gap-2 text-[12.5px] text-[#b42318]">
              <Icon name="close" className="h-3.5 w-3.5" /> Knock-out not met: {f.label}
            </li>
          ))}
        </ul>
      ) : null}
      {d && a.mode === "review" && a.report?.status !== "approved" ? (
        <div className="mt-5 flex items-center justify-between rounded-2xl border border-dashed border-accent/30 bg-accent-soft/50 px-4 py-3 text-[12.5px]">
          <span className="text-accent-strong">Draft score from proposals</span>
          <span className="font-medium tabular-nums">{d.score ?? "Insufficient evidence"}</span>
        </div>
      ) : null}
      {a.mode === "review" ? (
        <p className="mt-3 text-[11.5px] leading-relaxed text-subtle">
          Only reviewers see the draft. Lists and comparisons use the confirmed score.
        </p>
      ) : null}
      <ul className="mt-5 space-y-3">
        {lines.map((l, i) => (
          <li key={l.id}>
            <div className="mb-1.5 flex justify-between text-[12.5px]">
              <span className="truncate">
                {l.label} <span className="text-subtle">· {a.ratings[i]!.weight}</span>
              </span>
              <span className="text-subtle tabular-nums">{l.points ?? "—"}</span>
            </div>
            <span className="block h-1.5 overflow-hidden rounded-full bg-ink/[0.07]">
              <motion.span
                className="block h-full rounded-full bg-ink"
                animate={{ width: `${l.points ?? 0}%` }}
                transition={{ duration: 0.6, ease: EASE_OUT }}
              />
            </span>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function PolicyPanel({
  a,
  editable,
  onSet,
}: {
  a: AssessmentView;
  editable: boolean;
  onSet: (id: string, result: "met" | "not_met" | "unknown") => void;
}) {
  if (!a.policyChecks.length) return null;
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader
        title="Policy checks"
        subtitle="Must-haves and knock-outs. Flags only: nobody is rejected automatically."
      />
      <ul className="mt-4 space-y-3">
        {a.policyChecks.map((p) => (
          <li key={p.id} className="text-[12.5px]">
            <div className="flex items-start justify-between gap-2">
              <span>
                <span className="text-subtle">
                  {p.criterion === "must_have" ? "Must-have" : "Knock-out"}:{" "}
                </span>
                {p.label}
              </span>
              <Pill tone={POLICY[p.result]!.tone} dot={false}>
                {POLICY[p.result]!.label}
                {p.human ? " · you" : ""}
              </Pill>
            </div>
            {p.evidence[0] ? (
              <p className="mt-1 text-[11.5px] text-subtle">&ldquo;{p.evidence[0].quote}&rdquo;</p>
            ) : null}
            {editable ? (
              <div className="mt-1.5 flex gap-1">
                {(["met", "not_met", "unknown"] as const).map((v) => (
                  <button
                    key={v}
                    type="button"
                    onClick={() => onSet(p.id, v)}
                    className={cx(
                      "h-7 rounded-full px-2.5 text-[11.5px]",
                      p.human === v
                        ? "bg-ink text-white"
                        : "border border-line/70 bg-white text-muted hover:text-ink",
                    )}
                  >
                    {POLICY[v]!.label}
                  </button>
                ))}
              </div>
            ) : null}
          </li>
        ))}
      </ul>
    </Panel>
  );
}

function CvPanel({ a }: { a: AssessmentView }) {
  const [showAll, setShowAll] = useState(false);
  if (!a.cvChecks.length) return null;
  // What the interview said about the CV first; claims it never touched fold into a count.
  const discussed = a.cvChecks.filter((c) => c.result !== "not_discussed");
  const quiet = a.cvChecks.filter((c) => c.result === "not_discussed");
  const shown = showAll ? [...discussed, ...quiet] : discussed;
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader
        title="CV consistency"
        subtitle={`${discussed.length} of ${a.cvChecks.length} CV claims came up in the interview`}
      />
      <ul className="mt-4 space-y-3 text-[12.5px]">
        {shown.map((c) => (
          <li key={c.id} className="grid gap-1">
            <span className="flex items-start gap-2.5">
              <Pill tone={CV[c.result]!.tone} dot={false}>
                {CV[c.result]!.label}
              </Pill>
              <span className="text-muted">{c.cvQuote}</span>
            </span>
            {c.note && c.result !== "not_discussed" ? (
              <span className="pl-1 text-[11.5px] text-subtle">{c.note}</span>
            ) : null}
          </li>
        ))}
      </ul>
      {quiet.length ? (
        <button
          type="button"
          aria-expanded={showAll}
          onClick={() => setShowAll((v) => !v)}
          className="mt-3 text-[12.5px] font-medium text-ink underline-offset-2 hover:underline"
        >
          {showAll ? "Show fewer" : `Show the ${quiet.length} not discussed`}
        </button>
      ) : null}
    </Panel>
  );
}

type ListSection = "strengths" | "concerns" | "jobFit" | "openQuestions";

const SECTION_TITLES: [ListSection, string][] = [
  ["strengths", "Strengths"],
  ["concerns", "Concerns"],
  ["jobFit", "Job fit"],
  ["openQuestions", "Open questions for the next round"],
];

function ReportPanel({
  a,
  editable,
  busy,
  onSave,
}: {
  a: AssessmentView;
  editable: boolean;
  busy: boolean;
  onSave: (s: ReportSections) => Promise<unknown>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState<ReportSections | null>(null);
  const r = a.report;
  if (!r) return null;
  const sections = editing && draft ? draft : r.sections;
  const aiText = (k: ListSection, item: ReportItem) =>
    r.aiSections?.[k].some((x) => x.text === item.text) ?? false;
  const setItem = (k: ListSection, i: number, text: string) =>
    setDraft((d) => (d ? { ...d, [k]: d[k].map((x, j) => (j === i ? { ...x, text } : x)) } : d));
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader
        title={`Report · version ${r.version}`}
        subtitle={
          r.status === "approved"
            ? `Approved${r.approvedBy ? ` by ${r.approvedBy}` : ""}`
            : r.editedBy
              ? `Edited by ${r.editedBy}; AI-written lines are marked until approval`
              : "AI draft: edit anything before approving"
        }
        action={
          editable ? (
            editing ? (
              <span className="flex gap-2">
                <button
                  type="button"
                  onClick={() => setEditing(false)}
                  className="h-9 px-2 text-[12.5px] text-subtle"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={busy}
                  onClick={async () => {
                    if (draft && (await onSave(draft))) setEditing(false);
                  }}
                  className="h-9 rounded-full bg-ink px-4 text-[12.5px] font-medium text-white"
                >
                  Save
                </button>
              </span>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setDraft(structuredClone(r.sections));
                  setEditing(true);
                }}
                className="h-9 rounded-full border border-line bg-white px-3.5 text-[12.5px] font-medium hover:bg-surface"
              >
                {r.status === "approved" ? "Edit (new version)" : "Edit"}
              </button>
            )
          ) : null
        }
      />
      {r.critic && !r.critic.pass && r.critic.issues.length ? (
        <div
          className="mt-4 rounded-2xl bg-[#fff3df] p-3 text-[12.5px] text-[#8a5300]"
          role="status"
        >
          <p className="font-medium">The checker flagged these lines:</p>
          <ul className="mt-1 list-disc pl-5">
            {r.critic.issues.map((x, i) => (
              <li key={i}>
                {x.section} {x.index + 1}: {x.detail}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
      {editing && draft ? (
        <label className="mt-4 grid gap-1.5 text-[12.5px] font-medium">
          Summary
          <textarea
            rows={3}
            maxLength={1500}
            value={draft.summary}
            onChange={(e) => setDraft({ ...draft, summary: e.target.value })}
            className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[13px] font-normal focus:ring-2 focus:ring-accent/30 focus:outline-none"
          />
        </label>
      ) : null}
      <div className="mt-4 grid gap-5">
        {SECTION_TITLES.map(([k, title]) => (
          <section key={k}>
            <h3 className="text-[13px] font-medium">{title}</h3>
            {sections[k].length === 0 ? (
              <p className="mt-1 text-[12.5px] text-subtle">Nothing here.</p>
            ) : null}
            <ul className="mt-2 space-y-2">
              {sections[k].map((item, i) => (
                <li key={i} className="text-[13px] leading-relaxed text-muted">
                  {editing ? (
                    <textarea
                      aria-label={`${title} ${i + 1}`}
                      rows={2}
                      maxLength={400}
                      value={item.text}
                      onChange={(e) => setItem(k, i, e.target.value)}
                      className="w-full rounded-xl border border-line bg-white px-3 py-2 text-[13px] focus:ring-2 focus:ring-accent/30 focus:outline-none"
                    />
                  ) : (
                    <>
                      {item.text}
                      {r.status !== "approved" && aiText(k, item) ? (
                        <span className="ml-1.5 rounded-full bg-accent-soft px-1.5 text-[10.5px] text-accent-strong">
                          AI
                        </span>
                      ) : null}
                      {item.evidence[0] ? (
                        <span className="mt-0.5 block text-[11.5px] text-subtle">
                          &ldquo;{item.evidence[0].quote}&rdquo;
                        </span>
                      ) : null}
                    </>
                  )}
                </li>
              ))}
            </ul>
          </section>
        ))}
        <section>
          <h3 className="text-[13px] font-medium">Your recommendation</h3>
          {editing && draft ? (
            <textarea
              aria-label="Your recommendation"
              rows={3}
              maxLength={800}
              value={draft.verdict ?? ""}
              onChange={(e) => setDraft({ ...draft, verdict: e.target.value })}
              placeholder="For example: Suitable for a mid-level role; strengthen CI/CD before senior."
              className="mt-2 w-full rounded-xl border border-line bg-white px-3 py-2 text-[13px] focus:ring-2 focus:ring-accent/30 focus:outline-none"
            />
          ) : (
            <p className="mt-1 text-[13px] leading-relaxed text-muted">
              {sections.verdict?.trim() || (
                <span className="text-subtle">
                  Written by you, never by the AI. It appears as the final verdict in the PDF.
                </span>
              )}
            </p>
          )}
        </section>
      </div>
    </Panel>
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
          title={ready ? undefined : "Confirm every rating first"}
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
