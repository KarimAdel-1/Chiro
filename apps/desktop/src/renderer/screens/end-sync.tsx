import { Panel, PanelHeader, Pill } from "@ii/ui/live";
import type { BriefingView } from "@ii/validation/api/sessions";
import { useEffect, useState } from "react";
import { call, subscribe } from "../bridge";
import { Button } from "../kit";

/**
 * End & sync (spec.md §16.8 screen 7, task 25.2): what was captured and the upload's progress.
 * The local copy is deleted only after the server confirms the recording.
 */

export type EndSummary = {
  durationMs: number;
  questionsAsked: number;
  covered: number;
  recording: boolean;
};
type Upload = {
  sessionId: string;
  uploaded: number;
  total: number;
  state: "uploading" | "complete" | "failed" | "waiting";
};

const mins = (ms: number) => {
  const m = Math.round(ms / 60_000);
  return m < 1 ? "under a minute" : `${m} min`;
};

export function EndSync({
  sessionId,
  briefing,
  summary,
  onDone,
}: {
  sessionId: string;
  briefing: BriefingView;
  summary: EndSummary | null;
  onDone: () => void;
}) {
  const [upload, setUpload] = useState<Upload | null>(null);
  useEffect(
    () =>
      subscribe<Upload>("event:upload", (u) => {
        if (u.sessionId === sessionId) setUpload(u);
      }),
    [sessionId],
  );
  const must = briefing.role.mustHaves.length;
  const status = !summary?.recording
    ? { tone: "grey" as const, text: "Transcript only: no recording to upload" }
    : !upload || upload.state === "uploading"
      ? {
          tone: "violet" as const,
          text: upload
            ? `Uploading ${upload.uploaded} of ${upload.total} parts`
            : "Preparing the upload",
        }
      : upload.state === "complete"
        ? { tone: "green" as const, text: "Uploaded. The copy on this computer was deleted." }
        : upload.state === "waiting"
          ? { tone: "amber" as const, text: "Waiting for the connection. Kiviro keeps trying." }
          : { tone: "red" as const, text: "The upload failed. Kiviro will try again later." };

  return (
    <Panel className="mx-auto max-w-2xl p-6" label="Session ended">
      <PanelHeader
        title={`Interview with ${briefing.candidate.name} ended`}
        subtitle={`${briefing.interview.roundLabel} · ${briefing.role.title}`}
      />
      <dl className="mt-5 grid grid-cols-3 gap-4 text-[13px]">
        <div>
          <dt className="text-[12px] text-subtle">Length</dt>
          <dd className="mt-1 font-medium">{summary ? mins(summary.durationMs) : "—"}</dd>
        </div>
        <div>
          <dt className="text-[12px] text-subtle">Questions asked</dt>
          <dd className="mt-1 font-medium">{summary?.questionsAsked ?? 0}</dd>
        </div>
        <div>
          <dt className="text-[12px] text-subtle">Must-haves covered</dt>
          <dd className="mt-1 font-medium">
            {summary?.covered ?? 0} of {must}
          </dd>
        </div>
      </dl>
      <div className="mt-5" role="status" aria-live="polite">
        <Pill tone={status.tone}>{status.text}</Pill>
      </div>
      <div className="mt-6 flex flex-wrap gap-2">
        <Button
          onClick={() =>
            void call("window:openDashboard", { interviewId: briefing.interview.id }).catch(
              () => undefined,
            )
          }
        >
          Open in dashboard
        </Button>
        <Button variant="secondary" onClick={onDone}>
          Back to interviews
        </Button>
      </div>
    </Panel>
  );
}
