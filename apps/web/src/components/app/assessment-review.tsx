"use client";

import { BatBurst } from "./bat-burst";
import { LEVEL_POINTS, RATING_LEVELS, type RatingLevel } from "@ii/shared";
import { BatLoader } from "@ii/ui";
import type { AnswerVerdict } from "@ii/validation";
import { AnimatePresence, motion } from "motion/react";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import { reportPdfModel } from "@/lib/report-pdf-model";
import {
  type AssessmentPayload,
  type AssessmentView,
  type RatingView,
} from "@/lib/views/assessments";
import { Icon } from "../icons";
import { Avatar } from "../marketing/animated/kit";
import { EASE_OUT } from "../motion/reveal";
import { cx } from "../ui";
import { Panel, PanelHeader, Pill, type Tone } from "./kit";
import { ReportDocument } from "./report-document";
import { ScoreRing } from "./score-ring";

/**
 * The post-interview review (spec 03 task 6.2, Req 2–8): answer verdicts and proposed ratings are
 * drafts; the interviewer accepts or changes each (a change needs a reason), the confirmed score
 * updates from confirmed ratings only, and the report is approved once every rating is confirmed.
 * Hiring managers get the read-only view of the approved report (D7).
 */

/** Labels come from the `review` messages: `verdict.<key>`, `policy.<key>`, `cv.<key>`. */
const VERDICT: Record<AnswerVerdict, { tone: Tone }> = {
  correct: { tone: "green" },
  partially_correct: { tone: "amber" },
  incorrect: { tone: "red" },
  unclear: { tone: "grey" },
  not_applicable: { tone: "blue" },
};

const SOURCES = new Set(["bank", "plan", "suggestion", "rubric"]);

const POLICY: Record<string, { tone: Tone }> = {
  met: { tone: "green" },
  not_met: { tone: "red" },
  unknown: { tone: "grey" },
};

const CV: Record<string, { tone: Tone }> = {
  supported: { tone: "green" },
  contradicted: { tone: "amber" },
  not_discussed: { tone: "grey" },
};

const FAILURE_CODES = new Set([
  "ASSESSMENT_NO_TRANSCRIPT",
  "ASSESSMENT_NO_SPEAKERS",
  "ASSESSMENT_NO_RUBRIC",
  "ASSESSMENT_NOT_COMPLETED",
  "BUDGET_EXCEEDED",
  "SAFETY_CHECK_UNAVAILABLE",
]);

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
  const t = useTranslations("review");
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

  // Kiroween: a few bats fly off when the report is approved.
  const [celebrate, setCelebrate] = useState(false);
  const endCelebration = useCallback(() => setCelebrate(false), []);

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
      <BatBurst show={celebrate} onDone={endCelebration} />
      <div className="flex items-center gap-2 text-[13px]">
        <Link
          href={header.backHref}
          className="flex h-9 w-9 items-center justify-center rounded-full border border-line/70 bg-white"
        >
          <Icon name="arrowRight" className="h-4 w-4 rotate-180" />
          <span className="sr-only">{t("backTo", { label: header.backLabel })}</span>
        </Link>
        <span className="ms-2 text-subtle">
          <Link href={header.backHref} className="hover:text-ink">
            {header.backLabel}
          </Link>{" "}
          / <span className="text-ink">{t("crumb")}</span>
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
              {a?.practice ? <Pill tone="violet">{t("practiceBadge")}</Pill> : null}
              {a ? (
                <Pill
                  tone={approved ? "green" : a.report?.status === "needs_review" ? "amber" : "grey"}
                >
                  {approved
                    ? t("approved")
                    : a.report?.status === "needs_review"
                      ? t("needsReview")
                      : t("draft")}
                </Pill>
              ) : null}
            </div>
            <p className="text-[13px] text-muted">
              {header.roleTitle}
              {header.roundLabel ? ` · ${header.roundLabel}` : ""} · {t("interviewReview")}
            </p>
          </div>
          {a && review ? (
            <div className="hidden md:flex md:items-center md:gap-2">
              {payload.canStart ? (
                <button
                  type="button"
                  disabled={busy}
                  onClick={() => void start(false)}
                  className="h-11 rounded-full border border-line bg-white px-4 text-[13px] font-medium hover:bg-surface"
                >
                  {t("rerun")}
                </button>
              ) : null}
              {!a.practice ? (
                <ApproveAction
                  approved={approved}
                  ready={allConfirmed && !busy}
                  onApprove={() =>
                    void act(`/assessments/${a.id}/report/approve`, "POST", {
                      revision: a.report!.revision,
                    }).then((ok) => ok && setCelebrate(true))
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
          <p className="mt-3 text-[11.5px] text-subtle">{t("draftedByAi")}</p>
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
              {t("rerunWarning")}
              <button
                type="button"
                onClick={() => void start(true)}
                className="h-9 rounded-full bg-ink px-4 font-medium text-white"
              >
                {t("discardRerun")}
              </button>
              <button
                type="button"
                onClick={() => setConfirmRerun(false)}
                className="h-9 px-2 underline"
              >
                {t("keep")}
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
              <Panel className="p-4 text-[13px] text-muted">{t("newRunning")}</Panel>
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
            <ReportPanel a={a} header={header} workspaceId={workspaceId} />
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
                <PanelHeader title={t("clarify")} subtitle={t("clarifySub")} />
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
              <PanelHeader title={t("about")} />
              <ul className="mt-3 space-y-1.5 text-[12.5px] text-muted">
                {a.consent ? (
                  <li>
                    {t("consent")}{" "}
                    {a.consent.consentMode === "explicit_agreement" ? t("agreed") : t("told")}
                    {a.consent.noticeVersion
                      ? t("noticeVersion", { v: a.consent.noticeVersion })
                      : ""}
                    .
                  </li>
                ) : null}
                <li>{t("policyVersion", { v: a.policyVersion })}</li>
                {a.limitations.map((l) => (
                  <li key={l}>{l}</li>
                ))}
                {review && Object.keys(a.counts).length ? (
                  <li className="text-subtle">
                    {t("leftOut")}{" "}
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
          <div className="flex items-center gap-3 rounded-[22px] border border-white bg-white/90 p-2.5 ps-3 backdrop-blur-xl">
            <ScoreRing
              key={a.scores.confirmed?.score ?? "none"}
              value={a.scores.confirmed?.score ?? null}
              size={44}
              stroke={5}
            />
            <div className="min-w-0 flex-1 text-[12px] leading-tight">
              <p className="font-medium text-ink">{t("confirmedScore")}</p>
              <p className="mt-0.5 truncate text-subtle">
                {t("confirmedOf", { n: confirmedCount, total: ratings.length })}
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
  const t = useTranslations("review");
  const s = payload.state;
  return (
    <Panel className="p-6 sm:p-8">
      {s === "queued" || s === "running" ? (
        <BatLoader label={t("analysing")} />
      ) : s === "failed" ? (
        <div className="grid gap-3 text-[14px]">
          <p>
            {t("didntFinish")}{" "}
            {FAILURE_CODES.has(payload.errorCode ?? "")
              ? t(`failure.${payload.errorCode}`)
              : t("tryAgainDot")}
          </p>
          {payload.canStart ? (
            <button
              type="button"
              disabled={busy}
              onClick={onStart}
              className="h-10 w-fit rounded-full bg-ink px-5 text-[13px] font-medium text-white"
            >
              {t("tryAgain")}
            </button>
          ) : null}
        </div>
      ) : s === "none" ? (
        <div className="grid gap-3 text-[14px]">
          <p>{t("noAnalysis")}</p>
          {payload.canStart ? (
            <button
              type="button"
              disabled={busy}
              onClick={onStart}
              className="h-10 w-fit rounded-full bg-ink px-5 text-[13px] font-medium text-white"
            >
              {t("run")}
            </button>
          ) : (
            <p className="text-[13px] text-subtle">{t("startsOwn")}</p>
          )}
        </div>
      ) : (
        <p className="text-[14px] text-muted">{t("appearsOnApproval")}</p>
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
  const t = useTranslations("review");
  const reviewed = a.answers.filter((x) => x.human).length;
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader
        title={t("answers")}
        subtitle={t("answersSub")}
        action={
          <Pill tone="grey" dot={false}>
            {t("reviewedOf", { n: reviewed, total: a.answers.length })}
          </Pill>
        }
      />
      {a.answers.length === 0 ? (
        <p className="mt-4 text-[13px] text-subtle">{t("noPairs")}</p>
      ) : null}
      <ul className="mt-5 grid gap-3">
        {a.answers.map((x) => (
          <li key={x.id} className="rounded-[20px] bg-white/85 p-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <p dir="auto" className="max-w-xl text-[14px] font-medium">
                {x.question}
              </p>
              <span className="flex flex-wrap items-center gap-1.5">
                {x.guidance === "light" || x.guidance === "substantial" ? (
                  <Pill tone={x.guidance === "substantial" ? "amber" : "grey"} dot={false}>
                    {t(`guidance.${x.guidance}`)}
                  </Pill>
                ) : null}
                <Pill tone={VERDICT[x.verdict].tone}>
                  {x.failed && !x.human ? t("notEvaluated") : t(`verdict.${x.verdict}`)}
                  {x.human && x.ai && x.human.verdict !== x.ai.verdict ? ` · ${t("changed")}` : ""}
                </Pill>
              </span>
            </div>
            {x.interviewerSupplied ? (
              <p className="mt-2 flex gap-2 text-[12.5px] text-muted">
                <Icon name="spark" className="mt-0.5 h-3.5 w-3.5 shrink-0 text-warning" />
                <span>
                  <span className="font-medium text-ink">{t("guidance.supplied")}</span>{" "}
                  {x.interviewerSupplied}
                </span>
              </p>
            ) : null}
            {x.quote ? (
              <blockquote className="mt-3 border-s-2 border-accent/50 ps-3 text-[13px] leading-relaxed text-muted">
                <bdi dir="auto">&ldquo;{x.quote}&rdquo;</bdi>
                {transcriptHref ? (
                  <Link
                    href={`${transcriptHref}#session`}
                    className="ms-2 text-[11.5px] text-subtle tabular-nums hover:text-ink"
                  >
                    {mmss(x.atMs)}
                  </Link>
                ) : (
                  <span className="ms-2 text-[11.5px] text-subtle tabular-nums">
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
              {SOURCES.has(x.keyPointSource) ? t(`source.${x.keyPointSource}`) : ""}
              {x.ai ? ` · ${t("confidence", { v: x.ai.confidence })}` : ""}
              {x.human?.by ? ` · ${t("reviewedBy", { name: x.human.by })}` : ""}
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
                  {x.human?.verdict === x.ai.verdict ? t("accepted") : t("accept")}
                </button>
                <span className="px-1 text-[11.5px] text-subtle">{t("orChange")}</span>
                {(Object.keys(VERDICT) as AnswerVerdict[])
                  .filter((v) => v !== x.verdict)
                  .map((v) => (
                    <button
                      key={v}
                      type="button"
                      onClick={() => onVerdict(x.id, v)}
                      className="h-8 rounded-full border border-line/70 bg-white/70 px-3 text-[12px] text-muted hover:text-ink"
                    >
                      {t(`verdict.${v}`)}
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
  const t = useTranslations("review");
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader
        title={t("ratings")}
        subtitle={t("ratingsSub")}
        action={
          editable && a.ratings.some((r) => r.confirmed === null) ? (
            <button
              type="button"
              disabled={unopened > 0 || busy}
              onClick={onAcceptAll}
              title={unopened ? t("openEach", { n: unopened }) : undefined}
              className="h-9 rounded-full border border-line bg-white px-3.5 text-[12.5px] font-medium hover:bg-surface disabled:cursor-not-allowed disabled:opacity-60"
            >
              {unopened ? t("openEach", { n: unopened }) : t("acceptAll")}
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
  const t = useTranslations("review");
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
        className="flex w-full flex-wrap items-center justify-between gap-2 text-start"
      >
        <span className="text-[14px] font-medium">
          {r.label}{" "}
          <span className="text-[12px] font-normal text-subtle">
            · {t("weight", { n: r.weight })}
          </span>
        </span>
        <span className="text-[12px] text-subtle">
          {r.proposed ? (
            <>
              {t("proposed")}{" "}
              <span className="font-medium text-accent-strong">{t(`level.${r.proposed}`)}</span>
            </>
          ) : null}
          {r.failed ? ` · ${t("analysisFailed")}` : ""}
          {!r.opened && editable ? ` · ${t("notOpened")}` : ""}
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
                {t("anchor", {
                  level: (RATING_LEVELS as readonly string[]).includes(r.anchorLevel ?? "")
                    ? t(`level.${r.anchorLevel}`)
                    : (r.anchorLevel ?? ""),
                })}{" "}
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
                      <bdi dir="auto">&ldquo;{e.evidence.quote}&rdquo;</bdi>
                      {e.evidence.kind === "transcript" ? (
                        <span className="ms-1.5 text-[11px] text-subtle tabular-nums">
                          {mmss(e.evidence.atMs)}
                        </span>
                      ) : null}
                      <span className="sr-only">
                        {e.supports ? ` ${t("supports")}` : ` ${t("contradicts")}`}
                      </span>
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
              <span className="relative">{t(`level.${l}`)}</span>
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
            {t("why", { level: t(`level.${pending}`), proposed: t(`level.${r.proposed!}`) })}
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
              {t("confirmLevel", { level: t(`level.${pending}`) })}
            </button>
            <button
              type="button"
              onClick={() => setPending(null)}
              className="h-9 px-2 text-[12.5px] text-subtle"
            >
              {t("cancel")}
            </button>
          </span>
        </form>
      ) : null}
      {value && r.changeReason ? (
        <p className="mt-2 text-[11.5px] text-subtle">
          {t("changedReason", { reason: r.changeReason })}
        </p>
      ) : null}
    </li>
  );
}

function ScorePanel({ a, confirmedCount }: { a: AssessmentView; confirmedCount: number }) {
  const t = useTranslations("review");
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
        title={t("confirmedScore")}
        subtitle={t("confirmedOf", { n: confirmedCount, total: a.ratings.length })}
      />
      <div className="mt-5 flex items-center gap-5">
        <ScoreRing key={c?.score ?? "none"} value={c?.score ?? null} size={96} stroke={8} />
        <div className="text-[12.5px] text-muted">
          <p>
            {t("coverage")}{" "}
            <span className="font-medium text-ink">{Math.round((c?.coverage ?? 0) * 100)}%</span>
          </p>
          <p className="mt-0.5">{t("needed", { n: threshold })}</p>
          {c && c.score === null ? <p className="mt-1 text-warning">{t("insufficient")}</p> : null}
        </div>
      </div>
      {c?.knockOutFlags.length ? (
        <ul className="mt-4 space-y-1.5">
          {c.knockOutFlags.map((f) => (
            <li key={f.id} className="flex items-center gap-2 text-[12.5px] text-[#b42318]">
              <Icon name="close" className="h-3.5 w-3.5" />{" "}
              {t("knockOutNotMet", { label: f.label })}
            </li>
          ))}
        </ul>
      ) : null}
      {d && !c && a.mode === "review" && a.report?.status !== "approved" ? (
        <div className="mt-5 flex items-center justify-between rounded-2xl border border-dashed border-accent/30 bg-accent-soft/50 px-4 py-3 text-[12.5px]">
          <span className="text-accent-strong">{t("draftScore")}</span>
          <span className="font-medium tabular-nums">{d.score ?? t("insufficient")}</span>
        </div>
      ) : null}
      {a.mode === "review" ? (
        <p className="mt-3 text-[11.5px] leading-relaxed text-subtle">{t("draftNote")}</p>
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
  const t = useTranslations("review");
  if (!a.policyChecks.length) return null;
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader title={t("policy")} subtitle={t("policySub")} />
      <ul className="mt-4 space-y-3">
        {a.policyChecks.map((p) => (
          <li key={p.id} className="text-[12.5px]">
            <div className="flex items-start justify-between gap-2">
              <span>
                <span className="text-subtle">
                  {p.criterion === "must_have" ? t("mustHave") : t("knockOut")}:{" "}
                </span>
                {p.label}
              </span>
              <Pill tone={POLICY[p.result]!.tone} dot={false}>
                {t(`policyResult.${p.result}`)}
                {p.human ? ` · ${t("you")}` : ""}
              </Pill>
            </div>
            {p.evidence[0] ? (
              <p className="mt-1 text-[11.5px] text-subtle">&ldquo;{p.evidence[0].quote}&rdquo;</p>
            ) : null}
            {p.result === "unknown" &&
            p.evidence.length > 0 &&
            p.evidence.every((e) => e.kind === "cv") ? (
              <p className="mt-1 text-[11.5px] text-warning">{t("cvOnly")}</p>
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
                    {t(`policyResult.${v}`)}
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
  const t = useTranslations("review");
  const [showAll, setShowAll] = useState(false);
  if (!a.cvChecks.length) return null;
  // What the interview said about the CV first; claims it never touched fold into a count.
  const discussed = a.cvChecks.filter((c) => c.result !== "not_discussed");
  const quiet = a.cvChecks.filter((c) => c.result === "not_discussed");
  const shown = showAll ? [...discussed, ...quiet] : discussed;
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader
        title={t("cvTitle")}
        subtitle={t("cvSub", { n: discussed.length, total: a.cvChecks.length })}
      />
      <ul className="mt-4 space-y-3 text-[12.5px]">
        {shown.map((c) => (
          <li key={c.id} className="grid gap-1">
            <span className="flex items-start gap-2.5">
              <Pill tone={CV[c.result]!.tone} dot={false}>
                {t(`cvResult.${c.result}`)}
              </Pill>
              <span className="text-muted">{c.cvQuote}</span>
            </span>
            {c.note && c.result !== "not_discussed" ? (
              <span className="ps-1 text-[11.5px] text-subtle">{c.note}</span>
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
          {showAll ? t("showFewer") : t("showQuiet", { n: quiet.length })}
        </button>
      ) : null}
    </Panel>
  );
}

/** The report: the same document as the PDF (D16), written by the AI and read-only (D17). */
function ReportPanel({
  a,
  header,
  workspaceId,
}: {
  a: AssessmentView;
  header: ReviewHeader;
  workspaceId: string;
}) {
  const t = useTranslations("review");
  const r = a.report;
  if (!r) return null;
  const m = reportPdfModel(a, {
    candidateName: header.candidateName,
    roleTitle: header.roleTitle,
    roundLabel: header.roundLabel,
    date: r.approvedAt ?? a.createdAt,
  });
  const flagged = a.mode === "review" && r.status !== "approved" && r.critic && !r.critic.pass;
  return (
    <ReportDocument
      m={m}
      pdfHref={
        !a.practice && a.interviewId
          ? `/api/v1/workspaces/${workspaceId}/interviews/${a.interviewId}/report-pdf`
          : null
      }
      notice={
        flagged && r.critic!.issues.length ? (
          <div
            role="status"
            className="rounded-2xl bg-warning-soft px-4 py-3 text-[12.5px] text-warning"
          >
            <p className="font-medium">{t("flagged")}</p>
            <ul className="mt-1 list-disc space-y-0.5 ps-4">
              {r.critic!.issues.map((x, i) => (
                <li key={i}>
                  {x.section} {x.index + 1}: {x.detail}
                </li>
              ))}
            </ul>
          </div>
        ) : null
      }
    />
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
  const t = useTranslations("review");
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
          <Icon name="check" className="h-4 w-4" /> {t("approved")}
        </motion.span>
      ) : (
        <motion.button
          key="approve"
          type="button"
          disabled={!ready}
          onClick={onApprove}
          title={ready ? undefined : t("confirmFirst")}
          className={cx(
            "flex shrink-0 items-center gap-2 rounded-full bg-ink font-medium text-white transition-colors hover:bg-[#26262c] disabled:cursor-not-allowed disabled:bg-ink/15 disabled:text-muted",
            compact ? "h-10 px-4 text-[12.5px]" : "h-11 px-5 text-[13px]",
          )}
        >
          {compact ? t("approve") : t("approveReport")} <Icon name="check" className="h-4 w-4" />
        </motion.button>
      )}
    </AnimatePresence>
  );
}
