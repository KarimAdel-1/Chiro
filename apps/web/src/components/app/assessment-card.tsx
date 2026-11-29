"use client";

import Link from "next/link";
import { BatLoader } from "@ii/ui";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import type { AssessmentPayload } from "@/lib/views/assessments";

const FAILURES = new Set([
  "ASSESSMENT_NO_TRANSCRIPT",
  "ASSESSMENT_NO_SPEAKERS",
  "ASSESSMENT_NO_RUBRIC",
  "ASSESSMENT_NOT_COMPLETED",
  "BUDGET_EXCEEDED",
  "SAFETY_CHECK_UNAVAILABLE",
]);
import { Panel, PanelHeader, Pill } from "./kit";
import { ScoreRing } from "./score-ring";

/** The interview page's "Assessment" section (spec 03 task 6.2, Req 11.2). */
export function AssessmentCard({
  workspaceId,
  sessionId,
  reviewHref,
  initial,
}: {
  workspaceId: string;
  sessionId: string;
  reviewHref: string;
  initial: AssessmentPayload;
}) {
  const router = useRouter();
  const t = useTranslations("assessmentCard");
  const tr = useTranslations("review");
  const [payload, setPayload] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const a = payload.assessment;
  const s = payload.state;
  const label =
    s === "approved"
      ? { text: t("approved"), tone: "green" as const }
      : s === "needs_review"
        ? { text: t("ready"), tone: "amber" as const }
        : s === "queued" || s === "running"
          ? { text: t("analysing"), tone: "violet" as const }
          : s === "failed"
            ? { text: t("failed"), tone: "red" as const }
            : { text: t("notAnalysed"), tone: "grey" as const };
  async function start() {
    setError(null);
    const res = await api<AssessmentPayload>(
      `/workspaces/${workspaceId}/sessions/${sessionId}/assessment`,
      {
        method: "POST",
        body: {},
      },
    );
    if (!res.ok) return setError(res.error.message);
    setPayload(res.data);
    router.refresh();
  }
  const score = a?.scores.confirmed ?? null;
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader
        title={t("title")}
        subtitle={t("subtitle")}
        action={<Pill tone={label.tone}>{label.text}</Pill>}
      />
      <div className="mt-4 flex flex-wrap items-center gap-4">
        {a ? (
          <>
            <ScoreRing value={score?.score ?? null} size={52} stroke={5} />
            <p className="text-[13px] text-muted">
              {score
                ? score.score === null
                  ? t("insufficient")
                  : t("score", { n: score.score, c: Math.round(score.coverage * 100) })
                : t("noRating")}
            </p>
            <Link
              href={reviewHref}
              className="ml-auto inline-flex h-10 items-center rounded-full bg-ink px-4 text-[13px] font-medium text-white"
            >
              {s === "approved"
                ? t("openReport")
                : a.mode === "review"
                  ? t("openReview")
                  : t("openReport")}
            </Link>
          </>
        ) : s === "failed" ? (
          <p className="text-[13px] text-muted">
            {FAILURES.has(payload.errorCode ?? "")
              ? tr(`failure.${payload.errorCode}`)
              : tr("didntFinish")}
          </p>
        ) : s === "queued" || s === "running" ? (
          <BatLoader size="sm" label={tr("analysing")} />
        ) : (
          <p className="text-[13px] text-muted">
            {payload.canStart ? tr("noAnalysis") : t("appears")}
          </p>
        )}
        {!a && payload.canStart ? (
          <button
            type="button"
            onClick={() => void start()}
            className="ml-auto inline-flex h-10 items-center rounded-full bg-ink px-4 text-[13px] font-medium text-white"
          >
            {s === "failed" ? tr("tryAgain") : tr("run")}
          </button>
        ) : null}
      </div>
      {error ? <p className="mt-3 text-[13px] text-danger">{error}</p> : null}
    </Panel>
  );
}
