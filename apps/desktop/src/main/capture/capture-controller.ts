import type { ConsentBody } from "@ii/validation/api/sessions";
import type { CaptureCommand, IpcEventChannel } from "@ii/validation/desktop-ipc";
import type { CoverageItem } from "@ii/validation/live";
import type { ClientMessage, ServerMessage } from "@ii/validation/realtime";
import { ApiError, type ApiClient } from "../api";
import {
  EnergyVad,
  HeadphonesDetector,
  LevelCheck,
  dbOf,
  isEcho,
  type Commit,
  type TimedText,
} from "./audio-math";
import type { MintedToken, Piece } from "./stt";

/**
 * Capture, the audio check and direct transcription (spec 06 task 23). Electron, the network and
 * the clock are injected, so the rules are unit-tested:
 * - the audio check sends levels only and opens nothing (Req 9.6);
 * - nothing is minted, opened or joined before the server has bound a confirmed consent to a
 *   session (Req 5.5);
 * - audio goes from the capture window to main and from main straight to the provider; only
 *   text goes to our servers (Req 7);
 * - recording chunks are encrypted locally and uploaded after End (task 24); paused time records
 *   and sends nothing (Req 12); lost access stops live text at once and recording within 5
 *   minutes (D24).
 */

type Channel = "mic" | "system";
type Mode = "video_call" | "in_person";

export type SttLike = {
  start(): Promise<void>;
  appendPcm(pcm: Int16Array): void;
  commit(span: Commit): void;
  stop(): void;
  /** Wait for the transcription of committed pieces (End, Req 14.6). */
  drain?(timeoutMs: number): Promise<void>;
};
export type RealtimeLike = {
  connect(): Promise<void>;
  sendSegment(f: Extract<ClientMessage, { type: "segment.final" }>): void;
  send(m: ClientMessage): void;
  close(): void;
  /** Finals sent and not yet acknowledged. */
  readonly pendingSegments?: number;
};

export type StoreLike = {
  addChunk(channel: Channel, data: Uint8Array, durationMs: number): Promise<unknown>;
  flush(): Promise<void>;
  saveRecord(record: object): Promise<void>;
};

export type CaptureDeps = {
  api: ApiClient;
  workspaceId: () => Promise<string>;
  window: { send(cmd: CaptureCommand): void };
  emit: (channel: IpcEventChannel, data: unknown) => void;
  realtime: (opts: {
    workspaceId: string;
    sessionId: string;
    onMessage(m: ServerMessage): void;
    onState(s: "connected" | "offline" | "access_lost" | "refused"): void;
  }) => RealtimeLike;
  stt: (opts: {
    mint: () => Promise<MintedToken>;
    onPartial(text: string): void;
    onFinal(p: Piece): void;
    onState(s: "connected" | "reconnecting" | "unavailable"): void;
  }) => SttLike;
  micDeviceId: () => Promise<string | null>;
  freeBytes: () => Promise<number>;
  version: string;
  device: { os: string; arch: string };
  /** The local store (encrypted chunks and the record) and the upload loop (task 24). */
  recording: {
    create(meta: {
      sessionId: string;
      workspaceId: string;
      channels: Channel[];
    }): Promise<StoreLike>;
    upload(store: StoreLike): void;
  };
  now?: () => number;
  /** How long recording continues after access is lost (D24). */
  accessLostGraceMs?: number;
};

/** Opus at ~32 kbit/s per channel (spike 1.1) for the longest session, with room to spare. */
const BYTES_PER_CHANNEL_MINUTE = 4_000 * 60;
const DEFAULT_MAX_MINUTES = 120;

type Live = {
  workspaceId: string;
  sessionId: string;
  consentId: string;
  mode: Mode;
  startedAt: number;
  startedIso: string;
  recording: boolean;
  store: StoreLike;
  screenShareWarningAcknowledged: boolean | null;
  pausedAt: number | null;
  pauses: { fromMs: number; toMs: number }[];
  eventSeq: number;
  pendingEvents: { seq: number; atMs: number; type: string; code?: string }[];
  offline: boolean;
  reconnects: number;
  warningCodes: Set<string>;
  questionsAsked: number;
  coverage: CoverageItem[];
  flags: number;
  notes: number;
  timers: NodeJS.Timeout[];
  accessLost: boolean;
  seq: number;
  vad: Record<Channel, EnergyVad>;
  clockMs: Record<Channel, number>;
  stt: Partial<Record<Channel, SttLike>>;
  realtime: RealtimeLike;
  recentSystem: TimedText[];
};

export class CaptureController {
  private mode: Mode = "video_call";
  private phase: "idle" | "checking" | "live" | "ended" = "idle";
  private checks: Partial<Record<Channel, LevelCheck>> = {};
  private headphones = new HeadphonesDetector();
  private lastDb: Record<Channel, number> = { mic: -120, system: -120 };
  private lowDisk = false;
  /** The 5-minute silence prompt (Req 10.6): when anyone last spoke on any channel. */
  private lastVoiceAt = 0;
  private silencePrompted = false;
  /** Warnings that stay until their cause ends (level updates come every 100 ms). */
  private sticky = new Set<"access_lost" | "max_duration" | "long_silence">();
  /** The last capture failure, shown until the interviewer restarts capture (Req 12.7). */
  private failure: "mic_denied" | "mic_missing" | "system_unavailable" | "audio_failed" | null =
    null;
  private live: Live | null = null;
  /**
   * In person, until speaker labels exist (D29): who the interviewer says is speaking. Pieces
   * are labelled with it as they're transcribed; "pending" until the first click.
   */
  private inPersonSpeaker: "interviewer" | "candidate" | null = null;
  /** The session being ended: its recorders' last chunks still arrive after End. */
  private ending: Live | null = null;
  private stoppedWaiters: (() => void)[] = [];

  constructor(private readonly deps: CaptureDeps) {}

  private now() {
    return this.deps.now?.() ?? Date.now();
  }

  private channels(): Channel[] {
    return this.mode === "video_call" ? ["system", "mic"] : ["mic"];
  }

  private emitCapture(extra: Record<string, unknown> = {}) {
    const level = (db: number) => Math.max(0, Math.min(1, (db + 70) / 60));
    const warning = this.sticky.has("access_lost")
      ? "access_lost"
      : this.sticky.has("max_duration")
        ? "max_duration"
        : this.sticky.has("long_silence")
          ? "long_silence"
          : this.headphones.warn && this.mode === "video_call"
            ? "use_headphones"
            : this.lowDisk
              ? "low_disk"
              : undefined;
    this.deps.emit("event:capture", {
      state:
        this.phase === "checking"
          ? "checking"
          : this.phase === "live"
            ? this.live?.pausedAt !== null && this.live?.pausedAt !== undefined
              ? "paused"
              : this.live?.offline
                ? "offline"
                : this.live && !this.live.recording
                  ? "transcript_only"
                  : "recording"
            : this.phase === "ended"
              ? "ended"
              : "idle",
      levels: { mic: level(this.lastDb.mic), system: level(this.lastDb.system) },
      ...(warning ? { warning } : {}),
      ...(this.phase === "checking"
        ? {
            checks: {
              mic: !!this.checks.mic?.passed,
              ...(this.mode === "video_call" ? { system: !!this.checks.system?.passed } : {}),
            },
          }
        : {}),
      ...(this.live
        ? {
            sessionId: this.live.sessionId,
            elapsedMs: Math.max(0, this.now() - this.live.startedAt),
          }
        : {}),
      ...(this.failure ? { failure: this.failure } : {}),
      ...extra,
    });
  }

  /* ----------------------------------------------------------------- audio check (Req 9) */

  async check(mode: Mode, micDeviceId: string | undefined): Promise<{ started: true }> {
    if (this.phase === "live")
      throw new ApiError(409, "SESSION_IN_PROGRESS", "A session is running.");
    this.mode = mode;
    this.phase = "checking";
    this.checks = Object.fromEntries(this.channels().map((c) => [c, new LevelCheck()]));
    this.headphones = new HeadphonesDetector();
    this.failure = null;
    const need = DEFAULT_MAX_MINUTES * BYTES_PER_CHANNEL_MINUTE * this.channels().length * 2;
    this.lowDisk = (await this.deps.freeBytes().catch(() => Infinity)) < need;
    this.deps.window.send({
      type: "start",
      mode,
      micDeviceId: micDeviceId ?? (await this.deps.micDeviceId()),
      stream: false,
      record: false,
    });
    this.emitCapture();
    return { started: true };
  }

  stopCheck(): { stopped: true } {
    if (this.phase === "checking") {
      this.deps.window.send({ type: "stop" });
      this.phase = "idle";
      this.emitCapture();
    }
    return { stopped: true };
  }

  /** From the capture window: one level per channel per 100 ms. */
  onLevel(channel: Channel, db: number, ms: number) {
    this.lastDb[channel] = db;
    if (this.live && this.live.pausedAt === null) {
      const now = this.now();
      if (db > -45) {
        this.lastVoiceAt = now;
        this.silencePrompted = false;
        this.sticky.delete("long_silence");
      } else if (!this.silencePrompted && now - this.lastVoiceAt >= 5 * 60_000) {
        this.silencePrompted = true;
        this.sticky.add("long_silence");
      }
    }
    if (this.phase === "checking") this.checks[channel]?.push(db, ms);
    if (channel === "mic") this.headphones.push(this.lastDb.system, db);
    if (channel === "mic") this.emitCapture();
  }

  onFailed(code: "mic_denied" | "mic_missing" | "system_unavailable" | "audio_failed") {
    if (this.live) {
      // Req 12.7: a visible alert and a quality event; the session goes on.
      this.live.warningCodes.add(code);
      void this.postEvent("quality_warning", code);
    }
    this.failure = code;
    this.emitCapture();
  }

  /** From the capture window: one recorder chunk (Opus/WebM). */
  onChunk(channel: Channel, data: Uint8Array, durationMs: number) {
    const live = this.live ?? this.ending;
    if (!live || !live.recording || (live === this.live && live.pausedAt !== null)) return;
    void live.store.addChunk(channel, data, durationMs).catch(() => {
      live.warningCodes.add("disk_write_failed");
    });
  }

  /** The capture window has stopped its recorders and sent their last chunks. */
  onStopped() {
    const w = this.stoppedWaiters;
    this.stoppedWaiters = [];
    for (const r of w) r();
  }

  /** Waits for the recorders to flush; generous, because a busy machine can take seconds. */
  private stopCaptureWindow(timeoutMs = 15_000): Promise<void> {
    return new Promise<void>((resolve) => {
      const t = setTimeout(resolve, timeoutMs);
      this.stoppedWaiters.push(() => {
        clearTimeout(t);
        resolve();
      });
      this.deps.window.send({ type: "stop" });
    });
  }

  private elapsed(live: Live) {
    return Math.max(0, Math.round(this.now() - live.startedAt));
  }

  /** Session events (Req 12), idempotent by seq; kept and resent while offline. */
  private async postEvent(type: string, code?: string) {
    const live = this.live;
    if (!live) return;
    live.pendingEvents.push({
      seq: ++live.eventSeq,
      atMs: this.elapsed(live),
      type,
      ...(code ? { code } : {}),
    });
    const batch = live.pendingEvents.slice(0, 100);
    try {
      await this.deps.api.post(
        `/workspaces/${live.workspaceId}/sessions/${live.sessionId}/events`,
        { events: batch },
      );
      live.pendingEvents = live.pendingEvents.filter((e) => !batch.includes(e));
    } catch {
      // Offline: kept and sent with the next event.
    }
  }

  /** After a capture failure (Req 12.7): reopen the devices; the recording continues. */
  restart(): { restarted: boolean } {
    const live = this.live;
    if (!live) return { restarted: false };
    this.failure = null;
    this.deps.window.send({ type: "restart" });
    void this.postEvent("capture_restarted");
    this.emitCapture();
    return { restarted: true };
  }

  /* ---------------------------------------------------------------- pause (Req 12.1) */

  pause(): { paused: true } {
    const live = this.live;
    if (live && live.pausedAt === null) {
      live.pausedAt = this.elapsed(live);
      this.deps.window.send({ type: "pause", paused: true });
      live.realtime.send({ type: "capture.state", state: "paused", atMs: live.pausedAt });
      void this.postEvent("paused");
      this.emitCapture();
    }
    return { paused: true };
  }

  resume(): { resumed: true } {
    const live = this.live;
    if (live && live.pausedAt !== null) {
      live.pauses.push({ fromMs: live.pausedAt, toMs: this.elapsed(live) });
      live.pausedAt = null;
      this.deps.window.send({ type: "pause", paused: false });
      live.realtime.send({
        type: "capture.state",
        state: live.recording ? "recording" : "transcript_only",
        atMs: this.elapsed(live),
      });
      void this.postEvent("resumed");
      this.emitCapture();
    }
    return { resumed: true };
  }

  /* ------------------------------------------------------------ lost access (D24) */

  /** Stops live text at once; recording stops at End or after the grace period. */
  loseAccess() {
    const live = this.live;
    if (!live || live.accessLost) return;
    live.accessLost = true;
    for (const s of Object.values(live.stt)) s.stop();
    live.realtime.close();
    live.timers.push(
      setTimeout(
        () => {
          if (this.live === live) void this.end();
        },
        this.deps.accessLostGraceMs ?? 5 * 60_000,
      ),
    );
    this.sticky.add("access_lost");
    this.emitCapture();
  }

  /* ------------------------------------------------------------------- consent (Req 5) */

  async consent(interviewId: string, consent: ConsentBody) {
    const ws = await this.deps.workspaceId();
    return this.deps.api.post<{ consent: { id: string; outcome: string } }>(
      `/workspaces/${ws}/interviews/${interviewId}/consents`,
      consent,
    );
  }

  /* ---------------------------------------------------------- session and STT (Req 6, 7) */

  async start(opts: {
    interviewId: string;
    consentId: string;
    mode: Mode;
    screenShareWarningAcknowledged: boolean | null;
  }): Promise<{ sessionId: string }> {
    if (this.live) throw new ApiError(409, "SESSION_IN_PROGRESS", "A session is running.");
    const workspaceId = await this.deps.workspaceId();
    // The server binds the consent and refuses without one (CONSENT_REQUIRED); nothing below
    // runs until it has.
    const res = await this.deps.api.post<{
      session: { id: string; recordingEnabled?: boolean; sessionMaxMinutes?: number };
    }>(`/workspaces/${workspaceId}/interviews/${opts.interviewId}/sessions`, {
      consentId: opts.consentId,
      captureMode: opts.mode,
      appVersion: this.deps.version,
      device: this.deps.device,
    });
    const sessionId = res.session.id;
    const recording = res.session.recordingEnabled ?? true;
    const maxMinutes = res.session.sessionMaxMinutes ?? DEFAULT_MAX_MINUTES;
    this.mode = opts.mode;
    this.deps.window.send({ type: "stop" });
    // The store always exists: it also holds the encrypted record until the server has it.
    const store = await this.deps.recording.create({
      sessionId,
      workspaceId,
      channels: recording ? this.channels() : [],
    });
    const realtime = this.deps.realtime({
      workspaceId,
      sessionId,
      onMessage: (m) => this.onServerMessage(m),
      onState: (s) => this.onRealtimeState(s),
    });
    const live: Live = {
      workspaceId,
      sessionId,
      consentId: opts.consentId,
      mode: opts.mode,
      startedAt: this.now(),
      startedIso: new Date(this.now()).toISOString(),
      recording,
      store,
      screenShareWarningAcknowledged: opts.screenShareWarningAcknowledged,
      pausedAt: null,
      pauses: [],
      eventSeq: 0,
      pendingEvents: [],
      offline: false,
      reconnects: 0,
      warningCodes: new Set(),
      questionsAsked: 0,
      coverage: [],
      flags: 0,
      notes: 0,
      timers: [],
      accessLost: false,
      seq: 0,
      vad: { mic: new EnergyVad(), system: new EnergyVad() },
      clockMs: { mic: 0, system: 0 },
      stt: {},
      realtime,
      recentSystem: [],
    };
    this.live = live;
    this.phase = "live";
    this.lastVoiceAt = this.now();
    this.silencePrompted = false;
    this.inPersonSpeaker = null;
    this.sticky.clear();
    this.failure = null;
    for (const channel of this.channels()) {
      live.stt[channel] = this.deps.stt({
        mint: async () => {
          const t = await this.deps.api.post<{
            token: string;
            expiresAt: string;
            mode: "live" | "fake";
          }>(`/workspaces/${workspaceId}/sessions/${sessionId}/stt-token`, { channel });
          return { token: t.token, expiresAt: new Date(t.expiresAt), mode: t.mode };
        },
        onPartial: (text) => this.deps.emit("event:transcript", { kind: "partial", channel, text }),
        onFinal: (p) => this.onFinal(live, channel, p),
        onState: (s) => this.emitCapture({ stt: s }),
      });
    }
    await realtime.connect();
    await Promise.all(Object.values(live.stt).map((s) => s.start()));
    this.deps.window.send({
      type: "start",
      mode: opts.mode,
      micDeviceId: await this.deps.micDeviceId(),
      stream: true,
      record: recording,
    });
    void this.postEvent("started");
    // Req 12.6: a warning 5 minutes before the maximum length, then the session ends.
    const maxMs = maxMinutes * 60_000;
    live.timers.push(
      setTimeout(
        () => {
          this.sticky.add("max_duration");
          this.emitCapture();
        },
        Math.max(0, maxMs - 5 * 60_000),
      ),
      setTimeout(() => {
        if (this.live === live) void this.end();
      }, maxMs),
    );
    this.emitCapture();
    return { sessionId };
  }

  private onServerMessage(m: ServerMessage) {
    const live = this.live;
    if (live) {
      if (m.type === "suggestion.state" && m.status === "asked") live.questionsAsked++;
      if (m.type === "coverage.update") live.coverage = m.items;
      if (m.type === "session.joined") live.coverage = m.coverage;
    }
    this.deps.emit("event:live", m);
  }

  private onRealtimeState(s: "connected" | "offline" | "access_lost" | "refused") {
    const live = this.live;
    if (!live) return;
    if (s === "access_lost") return this.loseAccess();
    if (s === "offline" && !live.offline) {
      // Req 12.4: keep recording; live suggestions pause.
      live.offline = true;
      void this.postEvent("disconnected");
    } else if (s === "connected" && live.offline) {
      live.offline = false;
      live.reconnects++;
      void this.postEvent("reconnected");
    }
    this.emitCapture();
  }

  /** From the capture window, only while a session runs. */
  onPcm(channel: Channel, bytes: Uint8Array) {
    const live = this.live;
    if (!live || !live.stt[channel]) return;
    const pcm = new Int16Array(
      bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength),
    );
    const ms = (pcm.length / 24_000) * 1000;
    live.clockMs[channel] += ms;
    live.stt[channel]!.appendPcm(pcm);
    const commit = live.vad[channel].push(dbOf(pcm), ms, live.clockMs[channel]);
    if (commit) live.stt[channel]!.commit(commit);
  }

  private onFinal(live: Live, channel: Channel, p: Piece) {
    if (this.live !== live) return;
    if (channel === "system") {
      live.recentSystem.push(p);
      live.recentSystem = live.recentSystem.filter((s) => s.endMs > p.endMs - 30_000);
    } else if (live.mode === "video_call" && isEcho(p, live.recentSystem)) {
      return; // D28: the candidate's voice through the speakers, not the interviewer.
    }
    const speaker =
      channel === "system"
        ? "system"
        : live.mode === "video_call"
          ? "interviewer"
          : (this.inPersonSpeaker ?? "pending");
    const seg = {
      type: "segment.final" as const,
      seq: ++live.seq,
      channel,
      speaker,
      startMs: p.startMs,
      endMs: Math.max(p.endMs, p.startMs),
      text: p.text.slice(0, 4_000),
      silenceMs: Math.min(600_000, live.vad[channel].silenceMs(live.clockMs[channel])),
    };
    live.realtime.sendSegment(seg);
    this.deps.emit("event:transcript", {
      kind: "final",
      seq: seg.seq,
      channel,
      speaker,
      startMs: seg.startMs,
      endMs: seg.endMs,
      text: seg.text,
    });
  }

  /** In person: the interviewer marks who is speaking now (one click, Req 8.4). */
  setSpeaker(speaker: "interviewer" | "candidate" | "auto"): { speaker: string } {
    this.inPersonSpeaker = speaker === "auto" ? null : speaker;
    return { speaker };
  }

  send(m: ClientMessage) {
    const live = this.live;
    if (!live || live.accessLost) return;
    if (m.type === "note.add") {
      if (m.kind === "flag") live.flags++;
      else live.notes++;
    }
    live.realtime.send(m);
  }

  /**
   * End & sync (Req 25): stop capture and wait for the last chunks, end the session, save the
   * record encrypted, then upload in the background. Works offline and while paused.
   */
  async end(): Promise<{
    sessionId: string | null;
    summary?: { durationMs: number; questionsAsked: number; covered: number; recording: boolean };
  }> {
    const live = this.live;
    if (!live) {
      this.deps.window.send({ type: "stop" });
      this.phase = "idle";
      return { sessionId: null };
    }
    this.live = null;
    this.ending = live;
    for (const t of live.timers) clearTimeout(t);
    const endMs = this.elapsed(live);
    if (live.pausedAt !== null) live.pauses.push({ fromMs: live.pausedAt, toMs: endMs });
    await this.stopCaptureWindow();
    this.ending = null;
    // Req 14.6: the last words count. Commit a piece cut off by End, wait for the transcription
    // of everything committed, then for the realtime service to acknowledge the finals.
    if (!live.accessLost) {
      for (const ch of Object.keys(live.stt) as Channel[]) {
        const piece = live.vad[ch].flush();
        if (piece) live.stt[ch]!.commit(piece);
      }
      await Promise.all(Object.values(live.stt).map((s) => s.drain?.(2_500)));
      const until = Date.now() + 3_000;
      while ((live.realtime.pendingSegments ?? 0) > 0 && Date.now() < until)
        await new Promise((r) => setTimeout(r, 100));
    }
    for (const s of Object.values(live.stt)) s.stop();
    if (!live.accessLost) {
      await this.deps.api
        .post(`/workspaces/${live.workspaceId}/sessions/${live.sessionId}/end`, {})
        .catch(() => undefined);
      live.realtime.close();
    }
    await live.store.flush();
    await live.store.saveRecord({
      consentId: live.consentId,
      startedAt: live.startedIso,
      endedAt: new Date(live.startedAt + endMs).toISOString(),
      durationMs: endMs,
      captureMode: live.mode,
      pauses: live.pauses.slice(0, 200),
      reconnects: live.reconnects,
      audioQuality: {
        warnings: live.warningCodes.size,
        codes: [...live.warningCodes].slice(0, 20),
      },
      screenShareWarningAcknowledged: live.screenShareWarningAcknowledged,
      questionsAsked: live.questionsAsked,
      finalCoverage: live.coverage.slice(0, 200),
      flags: live.flags,
      notes: live.notes,
      appVersion: this.deps.version,
    });
    this.phase = "ended";
    const summary = {
      durationMs: endMs - live.pauses.reduce((n, p) => n + (p.toMs - p.fromMs), 0),
      questionsAsked: live.questionsAsked,
      covered: live.coverage.filter((c) => c.level === "covered").length,
      recording: live.recording,
    };
    // With the summary, so the screen can show End & sync when the app ended the session itself
    // (maximum length, lost access), not only when End was pressed.
    this.deps.emit("event:capture", { state: "ended", sessionId: live.sessionId, summary });
    // Uploads wait for the same user after lost access (D24); the upload loop checks that.
    this.deps.recording.upload(live.store);
    return { sessionId: live.sessionId, summary };
  }

  get isLive(): boolean {
    return !!this.live;
  }
}
