import type { ConsentBody } from "@ii/validation/api/sessions";
import type { CaptureCommand, IpcEventChannel } from "@ii/validation/desktop-ipc";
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
 *   text goes to our servers (Req 7).
 */

type Channel = "mic" | "system";
type Mode = "video_call" | "in_person";

export type SttLike = {
  start(): Promise<void>;
  appendPcm(pcm: Int16Array): void;
  commit(span: Commit): void;
  stop(): void;
};
export type RealtimeLike = {
  connect(): Promise<void>;
  sendSegment(f: Extract<ClientMessage, { type: "segment.final" }>): void;
  send(m: ClientMessage): void;
  close(): void;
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
  now?: () => number;
};

/** Opus at ~32 kbit/s per channel (spike 1.1) for the longest session, with room to spare. */
const BYTES_PER_CHANNEL_MINUTE = 4_000 * 60;
const DEFAULT_MAX_MINUTES = 120;

type Live = {
  workspaceId: string;
  sessionId: string;
  mode: Mode;
  startedAt: number;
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
  private live: Live | null = null;

  constructor(private readonly deps: CaptureDeps) {}

  private now() {
    return this.deps.now?.() ?? Date.now();
  }

  private channels(): Channel[] {
    return this.mode === "video_call" ? ["system", "mic"] : ["mic"];
  }

  private emitCapture(extra: Record<string, unknown> = {}) {
    const level = (db: number) => Math.max(0, Math.min(1, (db + 70) / 60));
    const warning =
      this.headphones.warn && this.mode === "video_call"
        ? "use_headphones"
        : this.lowDisk
          ? "low_disk"
          : undefined;
    this.deps.emit("event:capture", {
      state:
        this.phase === "checking"
          ? "checking"
          : this.phase === "live"
            ? "recording"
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
    const need = DEFAULT_MAX_MINUTES * BYTES_PER_CHANNEL_MINUTE * this.channels().length * 2;
    this.lowDisk = (await this.deps.freeBytes().catch(() => Infinity)) < need;
    this.deps.window.send({
      type: "start",
      mode,
      micDeviceId: micDeviceId ?? (await this.deps.micDeviceId()),
      stream: false,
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
    if (this.phase === "checking") this.checks[channel]?.push(db, ms);
    if (channel === "mic") this.headphones.push(this.lastDb.system, db);
    if (channel === "mic") this.emitCapture();
  }

  onFailed(code: "mic_denied" | "mic_missing" | "system_unavailable" | "audio_failed") {
    this.emitCapture({ failure: code });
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
    const res = await this.deps.api.post<{ session: { id: string } }>(
      `/workspaces/${workspaceId}/interviews/${opts.interviewId}/sessions`,
      {
        consentId: opts.consentId,
        captureMode: opts.mode,
        appVersion: this.deps.version,
        device: this.deps.device,
      },
    );
    const sessionId = res.session.id;
    this.mode = opts.mode;
    this.deps.window.send({ type: "stop" });
    const realtime = this.deps.realtime({
      workspaceId,
      sessionId,
      onMessage: (m) => this.deps.emit("event:live", m),
      onState: (s) =>
        this.emitCapture(
          s === "offline"
            ? { state: "offline" }
            : s === "access_lost"
              ? { warning: "access_lost" }
              : {},
        ),
    });
    const live: Live = {
      workspaceId,
      sessionId,
      mode: opts.mode,
      startedAt: this.now(),
      seq: 0,
      vad: { mic: new EnergyVad(), system: new EnergyVad() },
      clockMs: { mic: 0, system: 0 },
      stt: {},
      realtime,
      recentSystem: [],
    };
    this.live = live;
    this.phase = "live";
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
    });
    this.emitCapture();
    return { sessionId };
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
      channel === "system" ? "system" : live.mode === "video_call" ? "interviewer" : "pending";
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

  send(m: ClientMessage) {
    this.live?.realtime.send(m);
  }

  async end(): Promise<{ sessionId: string | null }> {
    const live = this.live;
    this.deps.window.send({ type: "stop" });
    if (!live) {
      this.phase = "idle";
      return { sessionId: null };
    }
    for (const s of Object.values(live.stt)) s.stop();
    await this.deps.api
      .post(`/workspaces/${live.workspaceId}/sessions/${live.sessionId}/end`, {})
      .catch(() => undefined);
    live.realtime.close();
    this.phase = "ended";
    this.emitCapture({ state: "ended" });
    this.live = null;
    return { sessionId: live.sessionId };
  }

  get isLive(): boolean {
    return !!this.live;
  }
}
