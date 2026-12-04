"use client";

/**
 * Browser audio for practice interviews (spec 06 Req 31, D19, D26):
 * - `PcmPlayer` plays the simulated candidate's speech (24 kHz PCM16 parts) gaplessly and says
 *   when the last scheduled part has finished;
 * - `BrowserStt` streams the interviewer's microphone to the provider's realtime transcription
 *   with a short-lived secret (plain WebSocket, ai-sdk.md), commits after 500 ms of silence
 *   (client VAD; `gpt-live-transcribe` has no server VAD) and reports final text with how long
 *   the channel has been silent (D8). Half-duplex: no audio is sent while the candidate speaks.
 * The microphone audio is never recorded or stored.
 */

import { VOICE_RATE, adpcmDecode } from "@ii/shared/voice-codec";

const RATE = 24_000;

export class PcmPlayer {
  private ctx: AudioContext | null = null;
  private nextAt = 0;
  private ends = new Map<number, number>();

  private context(): AudioContext {
    this.ctx ??= new AudioContext({ sampleRate: RATE });
    if (this.ctx.state === "suspended") void this.ctx.resume();
    return this.ctx;
  }

  /** Unlock audio on a user gesture (browsers block autoplay until then). */
  unlock() {
    this.context();
  }

  /** One part of the candidate's voice: 24 kHz PCM, or a coded 16 kHz part ("adpcm16"). */
  play(turnSeq: number, base64: string, codec?: "adpcm16") {
    const ctx = this.context();
    const bin = atob(base64);
    let buf: AudioBuffer;
    if (codec === "adpcm16") {
      const samples = adpcmDecode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
      if (!samples.length) return;
      buf = ctx.createBuffer(1, samples.length, VOICE_RATE);
      buf.getChannelData(0).set(samples);
    } else {
      const n = Math.floor(bin.length / 2);
      if (!n) return;
      buf = ctx.createBuffer(1, n, RATE);
      const ch = buf.getChannelData(0);
      for (let i = 0; i < n; i++) {
        const v = bin.charCodeAt(2 * i) | (bin.charCodeAt(2 * i + 1) << 8);
        ch[i] = (v >= 0x8000 ? v - 0x10000 : v) / 0x8000;
      }
    }
    const src = ctx.createBufferSource();
    src.buffer = buf;
    src.connect(ctx.destination);
    const at = Math.max(ctx.currentTime + 0.05, this.nextAt);
    src.start(at);
    this.nextAt = at + buf.duration;
    this.ends.set(turnSeq, this.nextAt);
  }

  /** Milliseconds until a turn's audio has finished playing (0 if nothing is queued). */
  remainingMs(turnSeq: number): number {
    const end = this.ends.get(turnSeq);
    if (!end || !this.ctx) return 0;
    return Math.max(0, (end - this.ctx.currentTime) * 1000);
  }

  get playing(): boolean {
    return !!this.ctx && this.nextAt > this.ctx.currentTime;
  }

  close() {
    void this.ctx?.close();
    this.ctx = null;
  }
}

const WORKLET = `
class Tap extends AudioWorkletProcessor {
  process(inputs) {
    const ch = inputs[0][0];
    if (ch) this.port.postMessage(ch.slice(0));
    return true;
  }
}
registerProcessor("chiro-tap", Tap);`;

export type SttEvents = {
  onPartial: (text: string) => void;
  onFinal: (seg: { startMs: number; endMs: number; text: string; silenceMs: number }) => void;
  onError: (reason: "mic" | "stt") => void;
};

export class BrowserStt {
  private ctx: AudioContext | null = null;
  private stream: MediaStream | null = null;
  private ws: WebSocket | null = null;
  private muted = false;
  private t0 = 0;
  private speaking = false;
  private quietMs = 0;
  private lastVoicedAt = 0;
  private speechStart = 0;
  private partial = "";
  private commits: { startMs: number; endMs: number }[] = [];
  private pending: Float32Array[] = [];
  private pendingLen = 0;

  constructor(private readonly events: SttEvents) {}

  async start(token: string): Promise<void> {
    try {
      this.stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          // The system's default microphone, where the browser offers it (Chrome, Edge).
          deviceId: { ideal: "default" },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          channelCount: 1,
        },
      });
    } catch {
      this.events.onError("mic");
      return;
    }
    this.ctx = new AudioContext({ sampleRate: RATE });
    await this.ctx.audioWorklet.addModule(
      URL.createObjectURL(new Blob([WORKLET], { type: "text/javascript" })),
    );
    const src = this.ctx.createMediaStreamSource(this.stream);
    const tap = new AudioWorkletNode(this.ctx, "chiro-tap");
    src.connect(tap);
    this.ws = new WebSocket("wss://api.openai.com/v1/realtime?intent=transcription", [
      "realtime",
      `openai-insecure-api-key.${token}`,
    ]);
    this.ws.onerror = () => this.events.onError("stt");
    this.ws.onmessage = (ev) => this.onProviderMessage(String(ev.data));
    this.t0 = performance.now();
    tap.port.onmessage = (ev: MessageEvent<Float32Array>) => this.onAudio(ev.data);
  }

  /** While the candidate speaks: stop sending audio (half-duplex, D19). */
  setMuted(muted: boolean) {
    this.muted = muted;
  }

  private now() {
    return Math.round(performance.now() - this.t0);
  }

  private onAudio(frame: Float32Array) {
    if (!this.ws) return;
    if (this.ws.readyState !== WebSocket.OPEN) {
      // Keep what's said while the connection opens; the first flush after it opens sends it.
      if (this.ws.readyState === WebSocket.CONNECTING && !this.muted) {
        this.pending.push(frame);
        this.pendingLen += frame.length;
      }
      return;
    }
    let sum = 0;
    for (const v of frame) sum += v * v;
    const db = 20 * Math.log10(Math.sqrt(sum / frame.length) + 1e-9);
    const voiced = !this.muted && db > -45;
    const frameMs = (frame.length / RATE) * 1000;
    if (!this.muted) {
      this.pending.push(frame);
      this.pendingLen += frame.length;
      if (this.pendingLen >= RATE * 0.04) this.flush();
    }
    if (voiced) {
      if (!this.speaking) this.speechStart = this.now();
      this.speaking = true;
      this.quietMs = 0;
      this.lastVoicedAt = this.now();
    } else if (this.speaking) {
      this.quietMs += frameMs;
      if (this.quietMs >= 500) {
        this.speaking = false;
        this.flush();
        this.ws.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
        this.commits.push({ startMs: this.speechStart, endMs: this.lastVoicedAt });
      }
    }
  }

  private flush() {
    if (!this.pendingLen || !this.ws) return;
    const pcm = new Int16Array(this.pendingLen);
    let o = 0;
    for (const f of this.pending)
      for (const v of f) pcm[o++] = Math.max(-1, Math.min(1, v)) * 0x7fff;
    this.pending = [];
    this.pendingLen = 0;
    let bin = "";
    const bytes = new Uint8Array(pcm.buffer);
    for (let i = 0; i < bytes.length; i += 0x8000)
      bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
    this.ws.send(JSON.stringify({ type: "input_audio_buffer.append", audio: btoa(bin) }));
  }

  private onProviderMessage(raw: string) {
    let m: { type?: string; delta?: string; transcript?: string };
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (m.type === "conversation.item.input_audio_transcription.delta" && m.delta) {
      this.partial += m.delta;
      this.events.onPartial(this.partial);
    } else if (m.type === "conversation.item.input_audio_transcription.completed") {
      const span = this.commits.shift() ?? { startMs: this.now(), endMs: this.now() };
      const text = (m.transcript ?? this.partial).trim();
      this.partial = "";
      this.events.onPartial("");
      if (text)
        this.events.onFinal({
          ...span,
          text,
          silenceMs: this.speaking ? 0 : Math.max(0, this.now() - this.lastVoicedAt),
        });
    } else if (m.type === "error") {
      this.events.onError("stt");
    }
  }

  stop() {
    this.ws?.close();
    this.stream?.getTracks().forEach((t) => t.stop());
    void this.ctx?.close();
    this.ws = null;
    this.stream = null;
    this.ctx = null;
  }
}
