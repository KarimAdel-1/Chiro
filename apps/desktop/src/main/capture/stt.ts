import WebSocket from "ws";
import type { Commit } from "./audio-math";

/**
 * Transcription for one channel (spec 06 task 23.4, D26). Main opens the provider's realtime
 * transcription with that channel's short-lived client secret; the renderer never sees it.
 * `gpt-live-transcribe` has no server VAD, so main commits each piece (`EnergyVad`) and pairs
 * the provider's completed text with the span it committed. A fake token (AI_FAKE=1 on the
 * server) opens no provider connection: the fixture source answers instead (D12).
 */

export const PROVIDER_URL = "wss://api.openai.com/v1/realtime?intent=transcription";

export type Piece = Commit & { text: string };

export type SourceEvents = {
  onPartial(text: string): void;
  onFinal(piece: Piece): void;
  onError(reason: "connect" | "closed" | "provider"): void;
};

export interface TranscriptSource {
  appendPcm(pcm: Int16Array): void;
  commit(span: Commit): void;
  close(): void;
  /** Pieces committed and not yet answered. */
  readonly pending: number;
  /** Resolves when the source can take audio (its connection is open, or failed to open). */
  ready(): Promise<void>;
}

/** The provider's realtime transcription over a plain WebSocket (ai-sdk.md). */
export class ProviderSource implements TranscriptSource {
  private ws: WebSocket;
  private open = false;
  private queue: string[] = [];
  private spans: Commit[] = [];
  private partial = "";
  private closedByUs = false;
  private readonly opened: Promise<void>;

  constructor(
    secret: string,
    private readonly events: SourceEvents,
    url = PROVIDER_URL,
  ) {
    this.ws = new WebSocket(url, { headers: { authorization: `Bearer ${secret}` } });
    this.opened = new Promise((resolve) => {
      this.ws.once("open", () => resolve());
      this.ws.once("error", () => resolve());
      this.ws.once("close", () => resolve());
    });
    this.ws.on("open", () => {
      this.open = true;
      for (const m of this.queue) this.ws.send(m);
      this.queue = [];
    });
    this.ws.on("message", (raw) => this.onMessage(String(raw)));
    this.ws.on("error", () => {
      if (!this.closedByUs) this.events.onError(this.open ? "closed" : "connect");
    });
    this.ws.on("close", () => {
      if (!this.closedByUs && this.open) this.events.onError("closed");
      this.open = false;
    });
  }

  ready(): Promise<void> {
    return this.opened;
  }

  private send(m: object) {
    const s = JSON.stringify(m);
    if (this.open) this.ws.send(s);
    else if (this.queue.length < 500) this.queue.push(s);
  }

  appendPcm(pcm: Int16Array) {
    this.send({
      type: "input_audio_buffer.append",
      audio: Buffer.from(pcm.buffer, pcm.byteOffset, pcm.byteLength).toString("base64"),
    });
  }

  commit(span: Commit) {
    this.spans.push(span);
    this.send({ type: "input_audio_buffer.commit" });
  }

  private onMessage(raw: string) {
    let m: { type?: string; delta?: string; transcript?: string };
    try {
      m = JSON.parse(raw) as typeof m;
    } catch {
      return;
    }
    if (m.type === "conversation.item.input_audio_transcription.delta" && m.delta) {
      this.partial += m.delta;
      this.events.onPartial(this.partial);
    } else if (m.type === "conversation.item.input_audio_transcription.completed") {
      const span = this.spans.shift();
      const text = (m.transcript ?? this.partial).trim();
      this.partial = "";
      this.events.onPartial("");
      if (span && text) this.events.onFinal({ ...span, text });
    } else if (m.type === "error") {
      // An empty commit (silence) is a harmless provider error; drop its span.
      this.spans.shift();
      this.events.onError("provider");
    }
  }

  /** Spans committed but not yet answered: a renewal waits for them before closing. */
  get pending(): number {
    return this.spans.length;
  }

  close() {
    this.closedByUs = true;
    this.ws.close();
  }
}

/**
 * Fake transcription (AI_FAKE=1, D12): each committed piece becomes the next line of a labelled
 * synthetic script, so the whole live path runs without a provider or a paid call.
 */
export class FixtureSource implements TranscriptSource {
  private i = 0;
  private timers = new Set<NodeJS.Timeout>();

  constructor(
    private readonly lines: readonly string[],
    private readonly events: SourceEvents,
    private readonly delayMs = 300,
  ) {}

  appendPcm() {}

  async ready(): Promise<void> {}

  get pending(): number {
    return this.timers.size;
  }

  commit(span: Commit) {
    const text = this.lines.length
      ? this.lines[this.i++ % this.lines.length]!
      : "(fake transcription)";
    const t = setTimeout(() => {
      this.timers.delete(t);
      this.events.onFinal({ ...span, text });
    }, this.delayMs);
    this.timers.add(t);
  }

  close() {
    for (const t of this.timers) clearTimeout(t);
    this.timers.clear();
  }
}

/**
 * How long the first connection may take before capture starts anyway (ADR-036). Audio sent before
 * the provider's socket opens waits in a queue and goes out in one burst, and the live words then
 * trail the speaker by that wait for the whole session (measured: about 1 s), so capture waits for
 * the socket; a slow provider never holds an interview up longer than this.
 */
export const FIRST_CONNECT_WAIT_MS = 4_000;

export type MintedToken = { token: string; expiresAt: Date; mode: "live" | "fake" };

/**
 * One channel's connection over the session: renews the client secret a minute before it
 * expires and reconnects with backoff when the connection drops. Audio keeps flowing to the
 * recorder either way; while there is no connection, pieces aren't transcribed.
 */
export class ChannelStt {
  private source: TranscriptSource | null = null;
  private renewTimer: NodeJS.Timeout | null = null;
  private retry = 0;
  private stopped = false;

  constructor(
    private readonly opts: {
      mint: () => Promise<MintedToken>;
      fixtureLines: readonly string[];
      events: SourceEvents & { onState(state: "connected" | "reconnecting" | "unavailable"): void };
      providerUrl?: string;
      now?: () => number;
    },
  ) {}

  /** Connects, and waits (at most FIRST_CONNECT_WAIT_MS) until the provider can take audio. */
  async start(): Promise<void> {
    await this.connect();
    const source = this.source;
    if (source)
      await Promise.race([
        source.ready(),
        new Promise<void>((r) => setTimeout(r, FIRST_CONNECT_WAIT_MS).unref?.()),
      ]);
  }

  private async connect(): Promise<void> {
    if (this.stopped) return;
    let token: MintedToken;
    try {
      token = await this.opts.mint();
    } catch {
      this.opts.events.onState("unavailable");
      return this.scheduleRetry();
    }
    const events: SourceEvents = {
      onPartial: (t) => this.opts.events.onPartial(t),
      onFinal: (p) => this.opts.events.onFinal(p),
      onError: (reason) => {
        if (reason === "provider") return;
        if (this.source !== next) return;
        this.opts.events.onState("reconnecting");
        this.scheduleRetry();
      },
    };
    const next: TranscriptSource =
      token.mode === "fake"
        ? new FixtureSource(this.opts.fixtureLines, events)
        : new ProviderSource(token.token, events, this.opts.providerUrl);
    const previous = this.source;
    this.source = next;
    this.retry = 0;
    this.opts.events.onState("connected");
    // The old connection gets a few seconds to answer what it already committed.
    if (previous) setTimeout(() => previous.close(), 5_000);
    const now = this.opts.now?.() ?? Date.now();
    const renewIn = Math.max(5_000, token.expiresAt.getTime() - now - 60_000);
    if (this.renewTimer) clearTimeout(this.renewTimer);
    this.renewTimer = setTimeout(() => void this.connect(), renewIn);
  }

  private scheduleRetry() {
    if (this.stopped) return;
    const ms = Math.min(30_000, 1_000 * 2 ** this.retry++) * (0.8 + Math.random() * 0.4);
    if (this.renewTimer) clearTimeout(this.renewTimer);
    this.renewTimer = setTimeout(() => void this.connect(), ms);
  }

  appendPcm(pcm: Int16Array) {
    this.source?.appendPcm(pcm);
  }

  commit(span: Commit) {
    this.source?.commit(span);
  }

  /** Wait (at most `timeoutMs`) for the provider to answer every committed piece (Req 14.6). */
  async drain(timeoutMs: number): Promise<void> {
    const until = Date.now() + timeoutMs;
    while ((this.source?.pending ?? 0) > 0 && Date.now() < until)
      await new Promise((r) => setTimeout(r, 100));
  }

  stop() {
    this.stopped = true;
    if (this.renewTimer) clearTimeout(this.renewTimer);
    this.source?.close();
    this.source = null;
  }
}
