import {
  CoveragePanel,
  cx,
  isTyping,
  StatusDot,
  SuggestionsPanel,
  TermLayer,
  TranscriptPanel,
  type CoverageRowView,
  type TranscriptLine,
} from "@ii/ui/live";
import type { BriefingView } from "@ii/validation/api/sessions";
import type { ServerMessage } from "@ii/validation/realtime";
import { useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { call, subscribe } from "../bridge";
import { Button, Notice } from "../kit";
import type { EndSummary } from "./end-sync";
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
  sessionId?: string;
  summary?: EndSummary;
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
  onEnded: (r: { sessionId: string | null; summary?: EndSummary }) => void;
}) {
  const [compact, setCompact] = useState(false);
  const [silenceDismissed, setSilenceDismissed] = useState(false);
  /** In person: who the interviewer says is speaking (D29 labels don't exist yet). */
  const [speaking, setSpeaking] = useState<"interviewer" | "candidate" | null>(null);
  const names = useMemo(() => ({ candidate: briefing.candidate.name, you: "You" }), [briefing]);
  const [state, dispatch] = useReducer(
    (s: LiveState, a: Action) =>
      a.t === "server" ? onServer(s, a.m, names) : onTranscript(s, a.e, names),
    initialLive,
  );
  const [cap, setCap] = useState<CaptureEvent | null>(null);
  const [ending, setEnding] = useState(false);
  /** Set once End & sync is shown, so pressing End and the "ended" event don't both navigate. */
  const left = useRef(false);
  /** Term explanations waiting for their `term.explanation` (Req 22). */
  const terms = useRef(new Map<string, (text: string | null) => void>());

  useEffect(() => {
    const offs = [
      subscribe<ServerMessage>("event:live", (m) => {
        if (m.type === "term.explanation") {
          terms.current.get(m.requestId)?.(m.text);
          terms.current.delete(m.requestId);
          return;
        }
        dispatch({ t: "server", m });
      }),
      subscribe<TranscriptEvent>("event:transcript", (e) => dispatch({ t: "transcript", e })),
      // Keep the clock when an event has no time (the "ended" one).
      subscribe<CaptureEvent>("event:capture", (e) =>
        setCap((prev) => ({ ...e, elapsedMs: e.elapsedMs ?? prev?.elapsedMs })),
      ),
    ];
    return () => offs.forEach((o) => o());
  }, []);

  const labels = useMemo(
    () => ({
      requirement: (id: string) =>
        (briefing.role.targets ?? briefing.role.mustHaves).find((m) => m.id === id)?.text,
      competency: (id: string) => briefing.role.targets?.find((m) => m.id === id)?.text,
      planItem: (id: string) => briefing.plan?.items.find((p) => p.id === id)?.question,
    }),
    [briefing],
  );
  const explain = useCallback(
    (term: string) =>
      new Promise<string | null>((resolve) => {
        const requestId = crypto.randomUUID();
        const done = (text: string | null) => {
          clearTimeout(timer);
          resolve(text);
        };
        const timer = setTimeout(() => {
          terms.current.delete(requestId);
          resolve(null);
        }, 15_000);
        terms.current.set(requestId, done);
        void call("copilot:send", {
          message: { type: "term.explain", requestId, term },
        }).catch(() => done(null));
      }),
    [],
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
    ended: "Ended",
  };

  // The app can end the session itself (maximum length, lost access): show End & sync then too.
  useEffect(() => {
    if (cap?.state !== "ended" || !cap.sessionId || left.current) return;
    left.current = true;
    onEnded({ sessionId: cap.sessionId, summary: cap.summary });
  }, [cap, onEnded]);

  async function togglePause() {
    await call(paused ? "capture:resume" : "capture:pause").catch(() => undefined);
  }

  async function end() {
    if (left.current) return;
    left.current = true;
    setEnding(true);
    const r = await call<{ sessionId: string | null; summary?: EndSummary }>("capture:end").catch(
      () => ({ sessionId: null }),
    );
    onEnded(r);
  }

  async function toggleCompact() {
    const next = !compact;
    await call("window:setCompact", { compact: next }).catch(() => undefined);
    setCompact(next);
  }

  /** I / C mark who speaks from now on; A goes back to the AI's labels (ADR-031). */
  function markSpeaker(who: "interviewer" | "candidate" | "auto") {
    setSpeaking(who === "auto" ? null : who);
    void call("capture:speaker", { speaker: who });
  }

  // F flags the moment (Req 20.1); in person, I = you are speaking, C = the candidate is. Never
  // while typing in a field. A, P and D are the suggestions panel's.
  const flagRef = useRef(flag);
  flagRef.current = flag;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "f") flagRef.current();
      if (mode !== "in_person") return;
      if (k === "i") markSpeaker("interviewer");
      if (k === "c") markSpeaker("candidate");
      if (k === "u") markSpeaker("auto");
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mode]);

  const correctSpeaker = (id: string, who: "interviewer" | "candidate") =>
    void call("copilot:send", { message: { type: "segment.speaker", segmentId: id, role: who } });
  const editLine = (id: string, text: string) =>
    void call("copilot:send", { message: { type: "transcript.edit", segmentId: id, text } });

  const [flags, setFlags] = useState(0);
  function flag() {
    if (ending) return;
    setFlags((n) => n + 1);
    void call("copilot:send", {
      message: {
        type: "note.add",
        noteId: crypto.randomUUID(),
        kind: "flag",
        atMs: cap?.elapsedMs ?? 0,
      },
    });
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
        <span className="flex items-center gap-1.5 rounded-full bg-[#e7f6ee] px-2.5 py-1 text-[12px] font-medium text-[#11743d]">
          {compact ? "Hidden" : "Hidden from screen share"}
        </span>
        <Button
          variant="secondary"
          className="ml-auto"
          disabled={ending}
          onClick={flag}
          aria-keyshortcuts="F"
          title="Flag this moment (F)"
        >
          Flag moment{flags ? ` · ${flags}` : ""}
        </Button>
        <Button variant="secondary" onClick={() => void toggleCompact()}>
          {compact ? "Expand" : "Compact"}
        </Button>
        <Button variant="secondary" disabled={ending} onClick={() => void togglePause()}>
          {paused ? "Resume" : "Pause"}
        </Button>
        <Button disabled={ending} onClick={() => void end()}>
          {ending ? "Ending…" : "End"}
        </Button>
      </div>
      {mode === "in_person" ? (
        <div
          className="flex flex-wrap items-center gap-2 rounded-2xl bg-white/80 px-4 py-2.5 text-[13px]"
          role="group"
          aria-label="Who's speaking"
        >
          <span className="font-medium">Who&apos;s speaking?</span>
          {(
            [
              ["auto", "Auto", "U"],
              ["interviewer", "You", "I"],
              ["candidate", briefing.candidate.name, "C"],
            ] as const
          ).map(([who, label, key]) => (
            <button
              key={who}
              type="button"
              aria-pressed={who === "auto" ? speaking === null : speaking === who}
              aria-keyshortcuts={key}
              onClick={() => markSpeaker(who)}
              className={cx(
                "flex h-9 items-center gap-2 rounded-full px-4",
                (who === "auto" ? speaking === null : speaking === who)
                  ? "bg-ink text-white"
                  : "border border-line/70 bg-white text-ink",
              )}
            >
              {label}
              <kbd className="rounded bg-black/10 px-1.5 text-[11px]">{key}</kbd>
            </button>
          ))}
          <span className="text-[12px] text-subtle">
            {speaking
              ? "New lines get this speaker until you press Auto. Fix any line in the transcript."
              : "Kiviro tells who's speaking. Press I or C to set it yourself; fix any line in the transcript."}
          </span>
        </div>
      ) : null}
      {cap?.stt === "reconnecting" || cap?.stt === "unavailable" ? (
        <Notice tone="warning">Transcription is reconnecting. Recording continues.</Notice>
      ) : null}
      {cap?.failure ? (
        <Notice>
          {cap.failure === "system_unavailable"
            ? "Kiviro lost the call's audio. Check that the call plays through this computer's default output."
            : "Kiviro lost the microphone. Check the device; the rest of the session is kept."}{" "}
          <button
            type="button"
            onClick={() => void call("capture:restart").catch(() => undefined)}
            className="ml-1 font-medium underline underline-offset-2"
          >
            Restart capture
          </button>
        </Notice>
      ) : null}
      {cap?.warning === "long_silence" && !silenceDismissed ? (
        <div className="flex flex-wrap items-center gap-2">
          <Notice tone="warning">
            No one has spoken for 5 minutes. Is the interview still on?
          </Notice>
          <Button variant="secondary" onClick={() => setSilenceDismissed(true)}>
            Still on
          </Button>
          <Button onClick={() => void end()}>End now</Button>
        </div>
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
      <TermLayer
        onExplain={explain}
        className={
          compact
            ? "grid gap-3"
            : // Fits the window: each panel scrolls on its own, so new questions stay in view.
              // Narrow windows: suggestions first.
              "grid gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:h-[calc(100vh-11.5rem)] lg:min-h-[420px] lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)_260px]"
        }
      >
        {compact ? (
          (() => {
            const now = [...state.lines, ...partials].at(-1);
            return now ? (
              <div className="rounded-[18px] border border-white/90 bg-white/70 px-4 py-3 backdrop-blur-xl">
                <p className="text-[12px] font-medium">{now.name}</p>
                <p className="mt-1 line-clamp-2 text-[13.5px] leading-[1.5] text-muted">
                  {now.text}
                </p>
              </div>
            ) : null;
          })()
        ) : (
          <TranscriptPanel
            className="order-2 h-[50vh] md:order-none md:h-[62vh] lg:h-full lg:min-h-0"
            lines={[...state.lines, ...partials]}
            onEdit={editLine}
            onSpeaker={correctSpeaker}
          />
        )}
        <SuggestionsPanel
          className={
            compact
              ? undefined
              : "order-1 max-h-[60vh] md:order-none md:h-[62vh] md:max-h-none lg:h-full lg:min-h-0"
          }
          compact={compact}
          items={state.suggestions}
          labels={labels}
          onExplain={explain}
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
        <CoveragePanel
          rows={rows}
          className="order-3 self-start md:col-span-2 lg:col-span-1 lg:max-h-full lg:overflow-y-auto"
          onSet={(row, set) =>
            void call("copilot:send", {
              message: {
                type: "coverage.set",
                targetType: row.targetType,
                targetId: row.targetId,
                state: set,
              },
            })
          }
        />
      </TermLayer>
    </div>
  );
}
