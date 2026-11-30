import { spawn } from "node:child_process";

/**
 * Audio helpers for the final transcript (ADR-032): decode a recording to 16 kHz mono PCM with
 * ffmpeg, cut it into pieces at pauses, and wrap a piece as WAV for the transcription API.
 */

export const RATE = 16_000;
const FRAME = RATE / 50; // 20 ms

/** Decode any recording ffmpeg reads (WebM/Opus from the app) to 16 kHz mono 16-bit PCM. */
export function decodeToPcm(bytes: Uint8Array, ffmpeg = "ffmpeg"): Promise<Int16Array> {
  return new Promise((resolve, reject) => {
    const p = spawn(ffmpeg, [
      "-hide_banner",
      "-loglevel",
      "error",
      "-i",
      "pipe:0",
      "-ac",
      "1",
      "-ar",
      String(RATE),
      "-f",
      "s16le",
      "pipe:1",
    ]);
    const out: Buffer[] = [];
    let err = "";
    p.stdout.on("data", (d: Buffer) => out.push(d));
    p.stderr.on("data", (d: Buffer) => (err += d.toString().slice(0, 500)));
    p.on("error", reject);
    p.on("close", (code) => {
      if (code !== 0) return reject(new Error(`ffmpeg exited ${code}: ${err.slice(0, 200)}`));
      const buf = Buffer.concat(out);
      resolve(new Int16Array(buf.buffer, buf.byteOffset, Math.floor(buf.byteLength / 2)));
    });
    p.stdin.on("error", () => undefined);
    p.stdin.end(Buffer.from(bytes));
  });
}

/** Loudness (RMS) of each 20 ms frame. */
export function frameRms(pcm: Int16Array): Float32Array {
  const n = Math.floor(pcm.length / FRAME);
  const out = new Float32Array(n);
  for (let f = 0; f < n; f++) {
    let sum = 0;
    for (let i = f * FRAME; i < (f + 1) * FRAME; i++) sum += pcm[i]! * pcm[i]!;
    out[f] = Math.sqrt(sum / FRAME);
  }
  return out;
}

/**
 * Cut points at pauses: a piece runs at least `minMs` and is closed at the first pause of `pauseMs`
 * (300 ms) after that, or at the quietest moment of its last 6 s when it reaches `maxMs`. Silent
 * pieces (nothing above the noise floor) are left out, so no silence is sent to be transcribed.
 * A video call's channel holds one speaker, so it's cut at every longer pause (the other person
 * talking): one turn per piece, each with its own start time (`TURN_PIECES`).
 */
/** One speaker per channel (video call): a piece per turn, closed at pauses of 0.9 s or more. */
export const TURN_PIECES = { minMs: 400, maxMs: 30_000, pauseMs: 900 } as const;

export function cutPieces(
  pcm: Int16Array,
  opts: { minMs?: number; maxMs?: number; pauseMs?: number } = {},
): { startMs: number; endMs: number }[] {
  const rms = frameRms(pcm);
  if (!rms.length) return [];
  const sorted = Float32Array.from(rms).sort();
  const floor = sorted[Math.floor(sorted.length * 0.1)] ?? 0;
  const speechLevel = sorted[Math.floor(sorted.length * 0.9)] ?? 0;
  // Quiet = within the bottom part between the noise floor and typical speech.
  const quiet = Math.max(60, floor + (speechLevel - floor) * 0.12);
  const minF = Math.round((opts.minMs ?? 20_000) / 20);
  const maxF = Math.round((opts.maxMs ?? 45_000) / 20);
  const pauseF = Math.round((opts.pauseMs ?? 300) / 20);
  const pieces: { startMs: number; endMs: number }[] = [];
  let start = 0;
  let run = 0;
  const close = (end: number) => {
    let loud = 0;
    for (let f = start; f < end; f++) if (rms[f]! > quiet * 1.5) loud++;
    if (loud >= 10) pieces.push({ startMs: start * 20, endMs: end * 20 });
    start = end;
    run = 0;
  };
  for (let f = 0; f < rms.length; f++) {
    run = rms[f]! < quiet ? run + 1 : 0;
    const len = f + 1 - start;
    if (len >= minF && run >= pauseF) close(f + 1 - Math.floor(run / 2));
    else if (len >= maxF) {
      let best = f;
      for (let g = Math.max(start + minF, f - 300); g <= f; g++) if (rms[g]! < rms[best]!) best = g;
      close(best + 1);
    }
  }
  if (start < rms.length) close(rms.length);
  return pieces;
}

/** A 16 kHz mono 16-bit WAV of `pcm[startMs, endMs)`. */
export function wavOf(pcm: Int16Array, startMs: number, endMs: number): Uint8Array {
  const a = Math.floor((startMs / 1000) * RATE);
  const b = Math.min(pcm.length, Math.floor((endMs / 1000) * RATE));
  const data = Buffer.from(pcm.buffer, pcm.byteOffset + a * 2, Math.max(0, b - a) * 2);
  const h = Buffer.alloc(44);
  h.write("RIFF", 0);
  h.writeUInt32LE(36 + data.length, 4);
  h.write("WAVEfmt ", 8);
  h.writeUInt32LE(16, 16);
  h.writeUInt16LE(1, 20);
  h.writeUInt16LE(1, 22);
  h.writeUInt32LE(RATE, 24);
  h.writeUInt32LE(RATE * 2, 28);
  h.writeUInt16LE(2, 32);
  h.writeUInt16LE(16, 34);
  h.write("data", 36);
  h.writeUInt32LE(data.length, 40);
  return new Uint8Array(Buffer.concat([h, data]));
}
