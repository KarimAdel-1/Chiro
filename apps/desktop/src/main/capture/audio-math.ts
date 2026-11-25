/**
 * Pure audio arithmetic for the desktop capture path (spec 06 Req 8, 9; D8, D26, D28). Levels and
 * timing only: nothing here analyses a voice (Req 8.6).
 */

export const RATE = 24_000;
/** A frame is "voiced" above this level (dBFS), as in the spike and the practice page. */
export const VOICE_DB = -45;

export function dbOf(frame: Int16Array): number {
  if (!frame.length) return -120;
  let sum = 0;
  for (const v of frame) sum += (v / 0x8000) ** 2;
  return 20 * Math.log10(Math.sqrt(sum / frame.length) + 1e-9);
}

export type Commit = { startMs: number; endMs: number };

/**
 * Energy VAD per channel (D26): a piece is committed after 500 ms of silence. It also tells how
 * long the channel has been silent, which the turn controller uses (D8).
 */
export class EnergyVad {
  private speaking = false;
  private quietMs = 0;
  private speechStart = 0;
  private lastVoicedAt = 0;

  constructor(
    private readonly commitAfterMs = 500,
    private readonly voiceDb = VOICE_DB,
  ) {}

  /** `atMs` is the frame's end on the session clock. Returns a commit when a piece ends. */
  push(db: number, frameMs: number, atMs: number): Commit | null {
    if (db > this.voiceDb) {
      if (!this.speaking) this.speechStart = atMs - frameMs;
      this.speaking = true;
      this.quietMs = 0;
      this.lastVoicedAt = atMs;
      return null;
    }
    if (!this.speaking) return null;
    this.quietMs += frameMs;
    if (this.quietMs < this.commitAfterMs) return null;
    this.speaking = false;
    return {
      startMs: Math.max(0, Math.round(this.speechStart)),
      endMs: Math.round(this.lastVoicedAt),
    };
  }

  /** End the current piece now (End pressed mid-sentence): its span, or null if silent. */
  flush(): Commit | null {
    if (!this.speaking) return null;
    this.speaking = false;
    return {
      startMs: Math.max(0, Math.round(this.speechStart)),
      endMs: Math.round(this.lastVoicedAt),
    };
  }

  /** Milliseconds of silence at `nowMs`; 0 while someone is speaking (D8). */
  silenceMs(nowMs: number): number {
    return this.speaking ? 0 : Math.max(0, Math.round(nowMs - this.lastVoicedAt));
  }

  get isSpeaking(): boolean {
    return this.speaking;
  }
}

/**
 * Audio check (Req 9.2): a channel passes once its level has stayed above the floor for 2 s.
 * Dropping below the floor restarts the count.
 */
export class LevelCheck {
  private aboveMs = 0;
  passed = false;

  constructor(
    private readonly floorDb = -50,
    private readonly needMs = 2_000,
  ) {}

  push(db: number, frameMs: number): boolean {
    if (this.passed) return true;
    this.aboveMs = db > this.floorDb ? this.aboveMs + frameMs : 0;
    if (this.aboveMs >= this.needMs) this.passed = true;
    return this.passed;
  }
}

/** Words for echo comparison: lower case, letters and digits only. */
function words(text: string): Set<string> {
  return new Set(text.toLowerCase().match(/[\p{L}\p{N}']+/gu) ?? []);
}

export function jaccard(a: string, b: string): number {
  const A = words(a);
  const B = words(b);
  if (!A.size && !B.size) return 0;
  let inter = 0;
  for (const w of A) if (B.has(w)) inter++;
  return inter / (A.size + B.size - inter);
}

export type TimedText = { startMs: number; endMs: number; text: string };

/**
 * D28: a `mic` piece that overlaps a `system` piece in time with a token Jaccard similarity of
 * at least 0.5 is the candidate's voice coming back through the speakers, and is dropped.
 */
export function isEcho(mic: TimedText, system: readonly TimedText[], slackMs = 1_500): boolean {
  return system.some(
    (s) =>
      mic.startMs <= s.endMs + slackMs &&
      s.startMs <= mic.endMs + slackMs &&
      jaccard(mic.text, s.text) >= 0.5,
  );
}

function pearson(x: number[], y: number[]): number {
  const n = x.length;
  if (n < 2) return 0;
  const mx = x.reduce((a, b) => a + b, 0) / n;
  const my = y.reduce((a, b) => a + b, 0) / n;
  let sxy = 0;
  let sxx = 0;
  let syy = 0;
  for (let i = 0; i < n; i++) {
    sxy += (x[i]! - mx) * (y[i]! - my);
    sxx += (x[i]! - mx) ** 2;
    syy += (y[i]! - my) ** 2;
  }
  return sxx && syy ? sxy / Math.sqrt(sxx * syy) : 0;
}

/**
 * D28 headphones warning: on a video call, the microphone rising 6 dB or more while the system
 * channel speaks, with an envelope correlation of 0.45 or more, means the candidate's voice
 * reaches the microphone. Fed with paired levels (one per ~100 ms window); keeps the last 30 s.
 */
export class HeadphonesDetector {
  private sys: number[] = [];
  private mic: number[] = [];

  constructor(private readonly maxWindows = 300) {}

  push(systemDb: number, micDb: number): void {
    this.sys.push(systemDb);
    this.mic.push(micDb);
    if (this.sys.length > this.maxWindows) {
      this.sys.shift();
      this.mic.shift();
    }
  }

  /** Needs at least 2 s of system speech and 2 s of quiet to judge. */
  get warn(): boolean {
    const speaking: number[] = [];
    const quiet: number[] = [];
    this.sys.forEach((d, i) => (d > VOICE_DB ? speaking : quiet).push(i));
    if (speaking.length < 20 || quiet.length < 20) return false;
    const mean = (ix: number[]) => ix.reduce((a, i) => a + this.mic[i]!, 0) / ix.length;
    const rise = mean(speaking) - mean(quiet);
    return rise >= 6 && pearson(this.sys, this.mic) >= 0.45;
  }
}

export function toInt16(f: Float32Array): Int16Array {
  const out = new Int16Array(f.length);
  for (let i = 0; i < f.length; i++) out[i] = Math.max(-1, Math.min(1, f[i]!)) * 0x7fff;
  return out;
}
