"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api-client";
import { ASSESSMENT_FAILURES, type AssessmentPayload } from "@/lib/views/assessments";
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
  const [payload, setPayload] = useState(initial);
  const [error, setError] = useState<string | null>(null);
  const a = payload.assessment;
  const s = payload.state;
  const label =
    s === "approved"
      ? { text: "Approved", tone: "green" as const }
      : s === "needs_review"
        ? { text: "Ready for your review", tone: "amber" as const }
        : s === "queued" || s === "running"
          ? { text: "Analysing", tone: "violet" as const }
          : s === "failed"
            ? { text: "Analysis failed", tone: "red" as const }
            : { text: "Not analysed", tone: "grey" as const };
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
        title="Assessment"
        subtitle="AI drafts of the answer review, ratings and report; people confirm them."
        action={<Pill tone={label.tone}>{label.text}</Pill>}
      />
      <div className="mt-4 flex flex-wrap items-center gap-4">
        {a ? (
          <>
            <ScoreRing value={score?.score ?? null} size={52} stroke={5} />
            <p className="text-[13px] text-muted">
              {score
                ? score.score === null
                  ? "Confirmed score: insufficient evidence"
                  : `Confirmed score ${score.score} · coverage ${Math.round(score.coverage * 100)}%`
                : "No rating confirmed yet."}
            </p>
            <Link
              href={reviewHref}
              className="ml-auto inline-flex h-10 items-center rounded-full bg-ink px-4 text-[13px] font-medium text-white"
            >
              {s === "approved"
                ? "Open report"
                : a.mode === "review"
                  ? "Open review"
                  : "Open report"}
            </Link>
          </>
        ) : s === "failed" ? (
          <p className="text-[13px] text-muted">
            {ASSESSMENT_FAILURES[payload.errorCode ?? ""] ?? "The analysis didn't finish."}
          </p>
        ) : s === "queued" || s === "running" ? (
          <p className="text-[13px] text-muted">
            Analysing the interview. This usually takes a minute.
          </p>
        ) : (
          <p className="text-[13px] text-muted">
            {payload.canStart ? "No analysis yet." : "The report appears here once it's approved."}
          </p>
        )}
        {!a && payload.canStart ? (
          <button
            type="button"
            onClick={() => void start()}
            className="ml-auto inline-flex h-10 items-center rounded-full bg-ink px-4 text-[13px] font-medium text-white"
          >
            {s === "failed" ? "Try again" : "Run analysis"}
          </button>
        ) : null}
      </div>
      {error ? <p className="mt-3 text-[13px] text-danger">{error}</p> : null}
    </Panel>
  );
}
