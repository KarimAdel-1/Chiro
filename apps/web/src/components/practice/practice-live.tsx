"use client";

import {
  CoveragePanel,
  LiveIcon,
  LiveStringsProvider,
  PersonaCard,
  Pill,
  StatusDot,
  SuggestionsPanel,
  TermLayer,
  TranscriptPanel,
  Voice,
  type CoverageRowView,
  type LiveStrings,
  type SuggestionAction,
  type TranscriptLine,
} from "@ii/ui/live";
import { PersonaCvButton } from "./persona-cv";
import type {
  CoverageItem,
  PracticeSessionView,
  ServerMessage,
  SuggestionOut,
} from "@ii/validation";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useMessages, useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import { Panel } from "../app/kit";
import { cx } from "../ui";
import { BrowserStt, PcmPlayer } from "./audio";
import { useLiveSocket } from "./use-live-socket";

const SPOT_KINDS = new Set([
  "vague_answer",
  "cv_contradiction",
  "self_contradiction",
  "unknown_requirement",
]);

type Targets = { id: string; label: string; must: boolean; type: "requirement" | "competency" }[];

/**
 * The practice room (spec 06 Req 31–32, D30): the conversation, the copilot's suggestions and
 * coverage, the same live panels as the desktop app. Speak (live mode) or type; the simulated
 * candidate answers aloud, and the copilot runs on each answer once it has finished playing.
 */
export function PracticeLive({
  workspaceId,
  slug,
  realtimeUrl,
  initial,
  targets,
  you,
}: {
  workspaceId: string;
  slug: string;
  realtimeUrl: string;
  initial: PracticeSessionView;
  targets: Targets;
  you: string;
}) {
  const t = useTranslations("practiceRoom");
  const tp = useTranslations("practice");
  const liveStrings = useMessages().live as unknown as Partial<LiveStrings>;
  const router = useRouter();
  const [ended, setEnded] = useState(initial.status !== "in_progress");
  const [lines, setLines] = useState<TranscriptLine[]>(() =>
    initial.transcript
      .filter((t) => t.text)
      .map((t) => ({
        id: t.id,
        who: t.speaker,
        name: t.speaker === "candidate" ? initial.persona.name : you,
        atMs: t.startMs,
        text: t.text!,
      })),
  );
  const [partial, setPartial] = useState("");
  const [suggestions, setSuggestions] = useState<SuggestionOut[]>([]);
  const [coverage, setCoverage] = useState<CoverageItem[]>([]);
  const [status, setStatus] = useState<string | undefined>();
  const [answering, setAnswering] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const [text, setText] = useState("");
  const [mic, setMic] = useState<"off" | "starting" | "on" | "unavailable" | "demo">("off");
  const player = useRef(new PcmPlayer());
  const stt = useRef<BrowserStt | null>(null);
  const seq = useRef(0);
  const startedAt = useMemo(() => Date.parse(initial.startedAt), [initial.startedAt]);
  // Starts at the session's start, not Date.now(): the server renders this page too, and a clock
  // read on each side differs by the time it takes to load (a hydration mismatch). The real time
  // follows straight after hydration.
  const [now, setNow] = useState(startedAt);

  useEffect(() => {
    setNow(Date.now());
    const t = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(t);
  }, []);
  const elapsed = Math.max(0, Math.floor((now - startedAt) / 1000));
  const left = Math.max(0, initial.limitSeconds - elapsed);

  const send = useRef<(m: Parameters<typeof socket.send>[0]) => void>(() => {});

  /** Term explanations waiting for their `term.explanation` (Req 22). */
  const terms = useRef(new Map<string, (text: string | null) => void>());

  /**
   * The end of the candidate's turn: mic back on, copilot told. Runs once per turn, from
   * `practice.audio_end` or from the watchdog below, whichever comes first.
   */
  const finished = useRef(new Set<number>());
  const watchdog = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const finishTurn = useCallback((turnSeq: number) => {
    clearTimeout(watchdog.current.get(turnSeq));
    watchdog.current.delete(turnSeq);
    if (finished.current.has(turnSeq)) return;
    finished.current.add(turnSeq);
    setSpeaking(false);
    stt.current?.setMuted(false);
    setLines((cur) => cur.map((l) => (l.id === `live-${turnSeq}` ? { ...l, live: false } : l)));
    send.current({ type: "practice.playback_done", turnSeq });
  }, []);
  /**
   * A dropped connection can lose the rest of the voice and its `audio_end`, which left the room
   * stuck on "answering" with the mic paused. With no audio for 10 s past what's already queued
   * to play, the turn ends anyway.
   */
  const armWatchdog = useCallback(
    (turnSeq: number) => {
      clearTimeout(watchdog.current.get(turnSeq));
      const ms = player.current.remainingMs(turnSeq) + 10_000;
      watchdog.current.set(
        turnSeq,
        setTimeout(() => finishTurn(turnSeq), ms),
      );
    },
    [finishTurn],
  );
  useEffect(() => {
    const timers = watchdog.current;
    return () => timers.forEach((t) => clearTimeout(t));
  }, []);
  const onMessage = useCallback(
    (m: ServerMessage) => {
      switch (m.type) {
        case "session.joined":
          setCoverage(m.coverage);
          setSuggestions(m.suggestions);
          if (m.copilot !== "live") setStatus(m.copilot === "ai_off" ? t("aiOff") : t("planOnly"));
          return;
        case "transcript.updated":
          setLines((cur) => {
            const i = cur.findIndex((l) => l.id === m.segmentId);
            const who =
              m.channel === "synthetic" || m.speaker === "candidate" ? "candidate" : "interviewer";
            const line: TranscriptLine = {
              id: m.segmentId,
              who,
              name: who === "candidate" ? initial.persona.name : you,
              atMs: m.startMs ?? cur[i]?.atMs ?? 0,
              text: m.text ?? cur[i]?.text ?? "",
            };
            if (i >= 0) return cur.map((l, k) => (k === i ? { ...l, text: line.text } : l));
            return [...cur.filter((l) => !(l.live && l.who === who)), line];
          });
          if (m.channel === "synthetic") setAnswering(false);
          return;
        case "practice.candidate_text":
          setAnswering(false);
          setSpeaking(true);
          stt.current?.setMuted(true);
          setLines((cur) => [
            ...cur,
            {
              id: `live-${m.turnSeq}`,
              who: "candidate",
              name: initial.persona.name,
              atMs: elapsed * 1000,
              text: m.text,
              live: true,
              note: m.scripted ? t("scripted") : undefined,
            },
          ]);
          armWatchdog(m.turnSeq);
          return;
        case "practice.audio":
          player.current.play(m.turnSeq, m.data, m.codec);
          armWatchdog(m.turnSeq);
          return;
        case "practice.audio_end": {
          clearTimeout(watchdog.current.get(m.turnSeq));
          const wait = m.durationMs > 0 ? player.current.remainingMs(m.turnSeq) : 0;
          setTimeout(() => finishTurn(m.turnSeq), wait + 150);
          return;
        }
        case "suggestions.update":
        case "suggestions.append":
          setSuggestions((cur) => {
            const known = new Set(cur.map((s) => s.id));
            return [...cur, ...m.items.filter((s) => !known.has(s.id))];
          });
          setStatus(undefined);
          return;
        case "suggestion.state":
          setSuggestions((cur) =>
            cur.map((s) => (s.id === m.suggestionId ? { ...s, status: m.status } : s)),
          );
          return;
        case "coverage.update":
          setCoverage(m.items);
          return;
        case "term.explanation":
          terms.current.get(m.requestId)?.(m.text);
          terms.current.delete(m.requestId);
          return;
        case "copilot.status":
          setStatus(m.message || undefined);
          return;
        case "session.status":
          if (m.status !== "in_progress") setEnded(true);
          return;
        default:
          return;
      }
    },
    [initial.persona.name, you, elapsed, t, armWatchdog, finishTurn],
  );

  const socket = useLiveSocket({
    url: realtimeUrl,
    workspaceId,
    sessionId: initial.id,
    onMessage,
    enabled: !ended,
  });
  send.current = socket.send;

  const startMic = async () => {
    player.current.unlock();
    setMic("starting");
    const res = await api<{ token: string; mode: "live" | "fake" }>(
      `/workspaces/${workspaceId}/practice-sessions/${initial.id}/stt-token`,
      { method: "POST", body: {} },
    );
    if (!res.ok) {
      setMic("unavailable");
      setStatus(res.error.message);
      return;
    }
    if (res.data.mode === "fake") {
      setMic("demo");
      return;
    }
    // The microphone's times count from when it was turned on; the transcript counts from the
    // start of the practice. Without this, the candidate's replies looked up to minutes late.
    let offsetMs = 0;
    const s = new BrowserStt({
      onPartial: setPartial,
      onFinal: (raw) => {
        const seg = { ...raw, startMs: raw.startMs + offsetMs, endMs: raw.endMs + offsetMs };
        socket.send({
          type: "segment.final",
          seq: seq.current++,
          channel: "mic",
          speaker: "interviewer",
          startMs: seg.startMs,
          endMs: Math.max(seg.endMs, seg.startMs),
          text: seg.text.slice(0, 4000),
          silenceMs: Math.min(600_000, seg.silenceMs),
        });
        setLines((cur) => [
          ...cur,
          {
            id: `mine-${seq.current}`,
            who: "interviewer",
            name: you,
            atMs: seg.startMs,
            text: seg.text,
          },
        ]);
        setAnswering(true);
      },
      onError: (why) => {
        setMic("unavailable");
        setStatus(why === "mic" ? t("noMic") : t("noStt"));
      },
    });
    stt.current = s;
    await s.start(res.data.token);
    // `start` sets its clock just before it resolves.
    offsetMs = Math.max(0, Date.now() - startedAt);
    if (stt.current === s) setMic((m) => (m === "starting" ? "on" : m));
  };

  useEffect(() => {
    const p = player.current;
    return () => {
      stt.current?.stop();
      p.close();
    };
  }, []);

  const ask = () => {
    const q = text.trim();
    if (!q || ended) return;
    player.current.unlock();
    socket.send({
      type: "practice.text_turn",
      turnId: crypto.randomUUID(),
      text: q.slice(0, 1000),
    });
    setText("");
    setAnswering(true);
  };

  const explain = useCallback(
    (term: string) =>
      new Promise<string | null>((resolve) => {
        const requestId = crypto.randomUUID();
        const timer = setTimeout(() => {
          terms.current.delete(requestId);
          resolve(null);
        }, 15_000);
        terms.current.set(requestId, (text) => {
          clearTimeout(timer);
          resolve(text);
        });
        send.current({ type: "term.explain", requestId, term });
      }),
    [],
  );

  const setCoverageBy = (row: CoverageRowView, state: "covered" | "not_covered" | "auto") =>
    socket.send({
      type: "coverage.set",
      targetType: row.targetType,
      targetId: row.targetId,
      state,
    });

  const onAction = (id: string, action: SuggestionAction) =>
    socket.send({
      type: "suggestion.action",
      actionId: crypto.randomUUID(),
      suggestionId: id,
      action,
    });

  const end = async () => {
    stt.current?.stop();
    setMic("off");
    await api(`/workspaces/${workspaceId}/practice-sessions/${initial.id}/end`, {
      method: "POST",
      body: {},
    });
    setEnded(true);
    router.refresh();
  };

  // End when the timer runs out (the realtime service also ends it at the limit).
  const endRef = useRef(end);
  endRef.current = end;
  useEffect(() => {
    if (left === 0 && !ended) void endRef.current();
  }, [left, ended]);

  const labels = useMemo(
    () => ({
      requirement: (id: string) => targets.find((t) => t.id === id)?.label,
      competency: (id: string) => targets.find((t) => t.id === id)?.label,
    }),
    [targets],
  );
  const rows: CoverageRowView[] = targets.map((t) => {
    const c = coverage.find((x) => x.targetId === t.id);
    return {
      targetType: t.type,
      targetId: t.id,
      level: c?.level ?? "not_covered",
      source: c?.source ?? "ai",
      label: t.label,
      must: t.must,
    };
  });
  const shownLines = partial
    ? [
        ...lines,
        {
          id: "partial",
          who: "interviewer" as const,
          name: you,
          atMs: elapsed * 1000,
          text: partial,
          live: true,
        },
      ]
    : lines;
  const mm = (s: number) =>
    `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

  const inputBar = (
    <form
      onSubmit={(e) => {
        e.preventDefault();
        ask();
      }}
      className="flex items-center gap-2 rounded-full border border-line/70 bg-white p-1.5 ps-4"
    >
      {speaking ? (
        <span className="flex min-w-0 flex-1 items-center gap-2 text-[13px] text-muted">
          <Voice />
          <span className="truncate">{t("answering", { name: initial.persona.name })}</span>
        </span>
      ) : answering ? (
        <span className="flex min-w-0 flex-1 items-center gap-2 text-[13px] text-muted">
          <StatusDot tone="amber" pulse />
          <span className="truncate">{t("thinking", { name: initial.persona.name })}</span>
        </span>
      ) : (
        <>
          <label className="sr-only" htmlFor="practice-question">
            {t("yourQuestion")}
          </label>
          <input
            id="practice-question"
            value={text}
            onChange={(e) => setText(e.target.value)}
            disabled={ended}
            placeholder={mic === "on" ? t("speakOrType") : t("type")}
            className="min-w-0 flex-1 bg-transparent text-[16px] outline-none placeholder:text-subtle sm:text-[14px]"
          />
        </>
      )}
      {text.trim() && !speaking && !answering ? (
        <button
          type="submit"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-full bg-ink text-white"
          aria-label={t("ask")}
        >
          <LiveIcon name="send" className="h-[18px] w-[18px]" />
        </button>
      ) : (
        <button
          type="button"
          onClick={mic === "on" ? () => (stt.current?.stop(), setMic("off")) : startMic}
          disabled={ended || mic === "starting" || mic === "unavailable" || mic === "demo"}
          aria-pressed={mic === "on"}
          aria-label={mic === "on" ? t("micOff") : t("micOn")}
          title={mic === "demo" ? t("demo") : undefined}
          className={cx(
            "flex h-10 w-10 shrink-0 items-center justify-center rounded-full disabled:opacity-40",
            mic === "on" ? "bg-ink text-white" : "bg-accent-soft text-accent",
          )}
        >
          <LiveIcon name="mic" className="h-[18px] w-[18px]" />
        </button>
      )}
    </form>
  );

  return (
    <LiveStringsProvider value={liveStrings}>
      <Panel className="flex flex-wrap items-center gap-x-4 gap-y-3 px-5 py-3.5">
        <span className="flex items-center gap-2 text-[13px]">
          <StatusDot
            tone={ended ? "grey" : socket.state === "open" ? "green" : "amber"}
            pulse={!ended && socket.state === "open"}
          />
          <span className="font-medium">
            {ended
              ? t("ended")
              : socket.state === "open"
                ? t("inProgress")
                : socket.state === "refused"
                  ? t("refused")
                  : t("connecting")}
          </span>
        </span>
        {!ended ? (
          <span className="text-[13px] text-subtle tabular-nums">
            {mm(elapsed)} / {mm(initial.limitSeconds)}
          </span>
        ) : null}
        <Pill tone="violet" className="hidden sm:inline-flex">
          {tp("persona")}
        </Pill>
        <span className="hidden text-[12.5px] text-subtle md:inline">
          {mic === "demo" ? t("demo") : tp("privacy")}
        </span>
        <div className="ms-auto">
          {!ended ? (
            <button
              type="button"
              onClick={end}
              className="flex h-9 items-center rounded-full bg-ink px-4 text-[12.5px] font-medium text-white hover:bg-[#26262c]"
            >
              {t("end")}
            </button>
          ) : (
            <a
              href={`/app/${slug}/interviews/practice`}
              className="flex h-9 items-center rounded-full border border-line/70 bg-white px-4 text-[12.5px] text-ink hover:bg-surface"
            >
              {t("new")}
            </a>
          )}
        </div>
      </Panel>

      {ended ? (
        <Panel className="p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="text-[15px] font-medium">{t("reviewComing")}</p>
              <p className="mt-1 text-[13px] text-muted">{t("reviewBody")}</p>
            </div>
            <Link
              href={`/app/${slug}/interviews/practice/${initial.id}/review`}
              className="inline-flex h-10 items-center rounded-full bg-ink px-4 text-[13px] font-medium text-white"
            >
              {t("openReview")}
            </Link>
          </div>
        </Panel>
      ) : null}

      {/* The live room fits the window from tablet width: conversation and suggestions side by
          side, each scrolling on its own, so new questions are always in view. Phones: the
          suggestions come first. */}
      <TermLayer
        onExplain={ended ? undefined : explain}
        className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,1fr)_minmax(0,1fr)] lg:h-[calc(100dvh-14rem)] lg:min-h-[480px] lg:grid-cols-[280px_minmax(0,1fr)_minmax(0,1.1fr)] xl:grid-cols-[300px_minmax(0,1fr)_420px]"
      >
        <div
          data-lenis-prevent
          className="order-3 flex min-h-0 min-w-0 flex-col gap-4 md:col-span-2 md:h-auto lg:order-none lg:col-span-1 lg:overflow-y-auto lg:overscroll-contain lg:[scrollbar-width:thin]"
        >
          <PersonaCard
            name={initial.persona.name}
            role={initial.roleTitle}
            seniority={initial.persona.seniority}
            background={initial.persona.background}
            weakSpots={initial.weakSpots.map((w) =>
              SPOT_KINDS.has(w.kind) ? tp(`spots.${w.kind}.label`) : w.kind,
            )}
            action={<PersonaCvButton name={initial.persona.name} cv={initial.persona.cv} />}
          />
          <CoveragePanel rows={rows} onSet={ended ? undefined : setCoverageBy} />
        </div>
        <TranscriptPanel
          title={t("conversation")}
          subtitle={ended ? t("transcript") : t("liveHint")}
          live={!ended}
          className="order-2 h-[55dvh] md:order-none md:h-[65dvh] lg:h-full lg:min-h-0"
          lines={shownLines}
          footer={!ended ? <div className="mt-4 hidden md:block">{inputBar}</div> : null}
        />
        <SuggestionsPanel
          items={suggestions}
          labels={labels}
          onAction={ended ? undefined : onAction}
          onExplain={ended ? undefined : explain}
          status={status}
          className="order-1 max-h-[60dvh] md:order-none md:h-[65dvh] md:max-h-none lg:h-full lg:min-h-0"
        />
      </TermLayer>

      {!ended ? (
        <div className="fixed inset-x-3 bottom-[calc(max(12px,env(safe-area-inset-bottom))+78px)] z-30 md:hidden">
          {inputBar}
        </div>
      ) : null}
    </LiveStringsProvider>
  );
}
