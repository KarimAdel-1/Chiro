import {
  CoveragePanel,
  StatusDot,
  SuggestionsPanel,
  TranscriptPanel,
  type CoverageRowView,
  type TranscriptLine,
} from "@ii/ui/live";
import type { BriefingView } from "@ii/validation/api/sessions";
import type { ServerMessage } from "@ii/validation/realtime";
import { useEffect, useMemo, useReducer, useState } from "react";
import { call, subscribe } from "../bridge";
import { Button, Notice } from "../kit";
import {
  initialLive,
  onServer,
  onTranscript,
  type LiveState,
  type TranscriptEvent,
} from "../live-state";

/**
 * The live view (task 23: transcript, suggestions and coverage over the shared panels; task 25
 * adds the compact window, content protection and End & sync).
 */

type CaptureEvent = {
  state: string;
  elapsedMs?: number;
  stt?: string;
  warning?: string;
  failure?: string;
};
type Action = { t: "server"; m: ServerMessage } | { t: "transcript"; e: TranscriptEvent };

const mmss = (ms: number) => {
  const s = Math.floor(ms / 1000);
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

export function Live({
  briefing,
  mode,
  onEnded,
}: {
  briefing: BriefingView;
  mode: "video_call" | "in_person";
  onEnded: () => void;
}) {
  const names = useMemo(() => ({ candidate: briefing.candidate.name, you: "You" }), [briefing]);
  const [state, dispatch] = useReducer(
    (s: LiveState, a: Action) =>
      a.t === "server" ? onServer(s, a.m) : onTranscript(s, a.e, names),
    initialLive,
  );
  const [cap, setCap] = useState<CaptureEvent | null>(null);
  const [ending, setEnding] = useState(false);

  useEffect(() => {
    const offs = [
      subscribe<ServerMessage>("event:live", (m) => dispatch({ t: "server", m })),
      subscribe<TranscriptEvent>("event:transcript", (e) => dispatch({ t: "transcript", e })),
      subscribe<CaptureEvent>("event:capture", setCap),
    ];
    return () => offs.forEach((o) => o());
  }, []);

  const labels = useMemo(
    () => ({
      requirement: (id: string) => briefing.role.mustHaves.find((m) => m.id === id)?.text,
      planItem: (id: string) => briefing.plan?.items.find((p) => p.id === id)?.question,
    }),
    [briefing],
  );
  const rows: CoverageRowView[] = briefing.role.mustHaves.map((m) => {
    const c = state.coverage.find((x) => x.targetId === m.id);
    return {
      targetType: "requirement",
      targetId: m.id,
      level: c?.level ?? "not_covered",
      source: c?.source ?? "ai",
      label: m.text,
      must: true,
    };
  });
  const partials: TranscriptLine[] = (["system", "mic"] as const)
    .filter((c) => state.partial[c])
    .map((c) => ({
      id: `partial-${c}`,
      who: c === "system" ? "candidate" : mode === "in_person" ? "other" : "interviewer",
      name: c === "system" ? names.candidate : mode === "in_person" ? "Speaker?" : names.you,
      atMs: cap?.elapsedMs ?? 0,
      text: state.partial[c],
      live: true,
    }));

  const paused = cap?.state === "paused";
  const STATE: Record<string, string> = {
    recording: "Recording",
    transcript_only: "Transcript only",
    paused: "Paused",
    offline: "Live suggestions paused",
  };

  async function togglePause() {
    await call(paused ? "capture:resume" : "capture:pause").catch(() => undefined);
  }

  async function end() {
    setEnding(true);
    await call("capture:end").catch(() => undefined);
    onEnded();
  }

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex items-center gap-2 rounded-full bg-white/80 px-3 py-1.5 text-[12.5px]">
          <StatusDot
            tone={paused ? "grey" : cap?.state === "offline" ? "amber" : "red"}
            pulse={!paused}
          />
          <span className="font-medium">{STATE[cap?.state ?? ""] ?? "Live"}</span>
          <span className="text-subtle tabular-nums">{mmss(cap?.elapsedMs ?? 0)}</span>
        </span>
        <span className="text-[12.5px] text-subtle">
          {briefing.candidate.name} · {mode === "video_call" ? "video call" : "in person"}
        </span>
        <Button
          variant="secondary"
          className="ml-auto"
          disabled={ending}
          onClick={() => void togglePause()}
        >
          {paused ? "Resume" : "Pause"}
        </Button>
        <Button disabled={ending} onClick={() => void end()}>
          {ending ? "Ending…" : "End"}
        </Button>
      </div>
      {cap?.stt === "reconnecting" || cap?.stt === "unavailable" ? (
        <Notice tone="warning">Transcription is reconnecting. Recording continues.</Notice>
      ) : null}
      {cap?.failure ? (
        <Notice>
          {cap.failure === "system_unavailable"
            ? "Kivra lost the call's audio. Check that the call plays through this computer's default output."
            : "Kivra lost the microphone. Check the device; the rest of the session is kept."}
        </Notice>
      ) : null}
      {paused ? (
        <Notice tone="info">Paused: nothing is recorded or transcribed until you resume.</Notice>
      ) : null}
      {cap?.warning === "max_duration" ? (
        <Notice tone="warning">5 minutes left: the session ends at its maximum length.</Notice>
      ) : null}
      {cap?.warning === "access_lost" ? (
        <Notice>Your access ended. Recording stops in 5 minutes.</Notice>
      ) : null}
      {state.status ? <Notice tone="info">{state.status}</Notice> : null}
      <div className="grid min-h-[60vh] gap-4 lg:grid-cols-[minmax(0,1fr)_380px_280px]">
        <TranscriptPanel lines={[...state.lines, ...partials]} />
        <SuggestionsPanel
          items={state.suggestions}
          labels={labels}
          onAction={(id, action) =>
            void call("copilot:send", {
              message: {
                type: "suggestion.action",
                actionId: crypto.randomUUID(),
                suggestionId: id,
                action,
              },
            })
          }
        />
        <CoveragePanel rows={rows} className="self-start" />
      </div>
    </div>
  );
}
