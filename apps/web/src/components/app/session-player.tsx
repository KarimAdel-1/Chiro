"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import { cx } from "../ui";
import { Pill } from "./kit";

/**
 * Playback (spec 06 Req 27.4): both channels play in step, a click on a line seeks there,
 * paused gaps are marked, flags and notes sit at their moment. "Transcript only" when recording
 * was off; "Recording deleted" after the retention period. Signed URLs live for 5 minutes and
 * are fetched when playback starts.
 */

type Transcript = {
  recordingEnabled: boolean;
  segments: {
    id: string;
    who: "interviewer" | "candidate" | "other";
    startMs: number;
    endMs: number;
    text: string | null;
  }[];
  notes: { id: string; kind: "note" | "flag"; atMs: number; text: string | null }[];
  pauses: { fromMs: number; toMs: number }[];
  channels: {
    channel: "mic" | "system";
    state: "ready" | "uploading" | "failed" | "deleted";
    durationMs: number | null;
  }[];
};

const mmss = (ms: number) => {
  const s = Math.max(0, Math.floor(ms / 1000));
  return `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;
};

/**
 * The recording and the transcript times skip paused time; pause and note times are on the
 * session clock. This moves a session-clock time onto the recording's clock.
 */
export function toRecordingTime(atMs: number, pauses: Transcript["pauses"]): number {
  let skipped = 0;
  for (const p of pauses) {
    if (p.toMs <= atMs) skipped += p.toMs - p.fromMs;
    else if (p.fromMs < atMs) skipped += atMs - p.fromMs;
  }
  return Math.max(0, atMs - skipped);
}

export function SessionPlayer({
  workspaceId,
  sessionId,
  candidateName,
}: {
  workspaceId: string;
  sessionId: string;
  candidateName: string;
}) {
  const tr = useTranslations("player");
  const [t, setT] = useState<Transcript | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [urls, setUrls] = useState<string[] | null>(null);
  const [playing, setPlaying] = useState(false);
  const [pos, setPos] = useState(0);
  const audios = useRef<HTMLAudioElement[]>([]);
  const base = `/workspaces/${workspaceId}/sessions/${sessionId}`;

  useEffect(() => {
    void api<{ transcript: Transcript }>(`${base}/transcript`).then((r) =>
      r.ok ? setT(r.data.transcript) : setError(r.error.message),
    );
  }, [base]);

  const ready = t?.channels.filter((c) => c.state === "ready") ?? [];
  const deleted = !!t && t.channels.length > 0 && t.channels.every((c) => c.state === "deleted");
  const uploading = t?.channels.some((c) => c.state === "uploading") ?? false;

  const load = useCallback(async () => {
    if (urls) return urls;
    const got: string[] = [];
    for (const c of ready) {
      const r = await api<{ url: string }>(`${base}/playback-url`, {
        method: "POST",
        body: { channel: c.channel },
      });
      if (r.ok) got.push(r.data.url);
      else setError(r.error.message);
    }
    setUrls(got);
    return got;
  }, [base, ready, urls]);

  // Both tracks follow the first one.
  useEffect(() => {
    const [lead, ...rest] = audios.current;
    if (!lead) return;
    const tick = () => {
      setPos(lead.currentTime * 1000);
      for (const a of rest)
        if (Math.abs(a.currentTime - lead.currentTime) > 0.25) a.currentTime = lead.currentTime;
    };
    lead.addEventListener("timeupdate", tick);
    lead.addEventListener("ended", () => setPlaying(false));
    return () => lead.removeEventListener("timeupdate", tick);
  }, [urls]);

  async function toggle() {
    await load();
    // Wait a frame for the audio elements to mount.
    await new Promise((r) => requestAnimationFrame(r));
    if (playing) {
      audios.current.forEach((a) => a.pause());
      setPlaying(false);
    } else {
      await Promise.all(audios.current.map((a) => a.play().catch(() => undefined)));
      setPlaying(true);
    }
  }

  async function seek(ms: number) {
    await load();
    await new Promise((r) => requestAnimationFrame(r));
    for (const a of audios.current) a.currentTime = ms / 1000;
    setPos(ms);
  }

  const items = useMemo(() => {
    if (!t) return [];
    type Item =
      | { at: number; kind: "seg"; seg: Transcript["segments"][number] }
      | { at: number; kind: "pause"; p: Transcript["pauses"][number] }
      | { at: number; kind: "note"; n: Transcript["notes"][number] };
    const all: Item[] = [
      ...t.segments.map((seg) => ({ at: seg.startMs, kind: "seg" as const, seg })),
      ...t.pauses.map((p) => ({
        at: toRecordingTime(p.fromMs, t.pauses),
        kind: "pause" as const,
        p,
      })),
      ...t.notes.map((n) => ({ at: toRecordingTime(n.atMs, t.pauses), kind: "note" as const, n })),
    ];
    return all.sort((a, b) => a.at - b.at);
  }, [t]);

  if (error) return <p className="text-[13px] text-danger">{error}</p>;
  if (!t) return <p className="text-[13px] text-subtle">{tr("loading")}</p>;

  return (
    <div className="grid gap-4">
      <div className="flex flex-wrap items-center gap-3">
        {!t.recordingEnabled ? (
          <Pill tone="grey">{tr("transcriptOnly")}</Pill>
        ) : deleted ? (
          <Pill tone="grey">{tr("deleted")}</Pill>
        ) : uploading ? (
          <Pill tone="violet">{tr("uploading")}</Pill>
        ) : ready.length ? (
          <>
            <button
              type="button"
              onClick={() => void toggle()}
              className="flex h-10 items-center rounded-full bg-ink px-4 text-[13px] font-medium text-white"
            >
              {playing ? tr("pause") : tr("play")}
            </button>
            <span className="text-[12.5px] text-subtle tabular-nums">{mmss(pos)}</span>
          </>
        ) : (
          <Pill tone="red">{tr("unavailable")}</Pill>
        )}
      </div>
      {urls?.map((u, i) => (
        <audio
          key={u}
          ref={(el) => {
            if (el) audios.current[i] = el;
          }}
          src={u}
          preload="auto"
          className="hidden"
        />
      ))}
      <ol className="grid max-h-[520px] gap-1 overflow-y-auto overscroll-contain pe-1">
        {items.map((it) =>
          it.kind === "pause" ? (
            <li key={`p-${it.p.fromMs}`} className="py-1 text-center text-[11.5px] text-subtle">
              {tr("paused", { from: mmss(it.p.fromMs), to: mmss(it.p.toMs) })}
            </li>
          ) : it.kind === "note" ? (
            <li key={it.n.id} className="px-3 py-1 text-[12px] text-warning">
              {tr(it.n.kind === "flag" ? "flaggedAt" : "noteAt", { at: mmss(it.at) })}
              {it.n.text ? `: ${it.n.text}` : ""}
            </li>
          ) : (
            <li key={it.seg.id}>
              <button
                type="button"
                disabled={!ready.length || !t.recordingEnabled}
                onClick={() => void seek(it.seg.startMs)}
                className={cx(
                  "w-full rounded-xl px-3 py-2 text-start text-[13px] transition-colors enabled:hover:bg-white",
                  pos >= it.seg.startMs && pos < it.seg.endMs + 500 && "bg-white",
                )}
              >
                <span className="text-[11.5px] text-subtle tabular-nums">
                  {mmss(it.seg.startMs)} ·{" "}
                  {it.seg.who === "candidate"
                    ? candidateName
                    : it.seg.who === "interviewer"
                      ? tr("interviewer")
                      : tr("speaker")}
                </span>
                <span className="mt-0.5 block leading-relaxed">
                  {it.seg.text ?? <em className="text-subtle">{tr("textDeleted")}</em>}
                </span>
              </button>
            </li>
          ),
        )}
      </ol>
    </div>
  );
}
