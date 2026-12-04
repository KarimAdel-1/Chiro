/**
 * The practice candidate's voice on the wire. Speech arrives from the provider as 24 kHz 16-bit
 * mono PCM: 48 KB a second, 64 KB as base64, more than a slow connection carries in real time,
 * so the voice fell behind and the room waited. Each part is resampled to 16 kHz and coded as
 * IMA ADPCM (4 bits a sample): 8 KB a second, a sixth of the PCM. No dependencies, and every
 * part decodes on its own (its first sample and step index lead it), so a lost part never breaks
 * the next one.
 *
 * Layout of a part: int16 LE first sample · uint8 step index · uint8 1 when the last nibble is
 * padding · 4-bit codes, low nibble first. Runs in Node (the realtime service) and in the browser.
 */

/** The rate the browser plays a coded part at. */
export const VOICE_RATE = 16_000;
const SOURCE_RATE = 24_000;

const STEPS = [
  7, 8, 9, 10, 11, 12, 13, 14, 16, 17, 19, 21, 23, 25, 28, 31, 34, 37, 41, 45, 50, 55, 60, 66, 73,
  80, 88, 97, 107, 118, 130, 143, 157, 173, 190, 209, 230, 253, 279, 307, 337, 371, 408, 449, 494,
  544, 598, 658, 724, 796, 876, 963, 1060, 1166, 1282, 1411, 1552, 1707, 1878, 2066, 2272, 2499,
  2749, 3024, 3327, 3660, 4026, 4428, 4871, 5358, 5894, 6484, 7132, 7845, 8630, 9493, 10442, 11487,
  12635, 13899, 15289, 16818, 18500, 20350, 22385, 24623, 27086, 29794, 32767,
];
const INDEX_STEP = [-1, -1, -1, -1, 2, 4, 6, 8];

const clamp16 = (v: number) => (v > 32767 ? 32767 : v < -32768 ? -32768 : v);

/** 24 kHz → 16 kHz: a light low-pass, then two output samples for every three input samples. */
export function resampleTo16k(pcm: Int16Array): Int16Array {
  const n = pcm.length;
  const out = new Int16Array(Math.floor((n * VOICE_RATE) / SOURCE_RATE));
  const at = (i: number) => pcm[Math.min(n - 1, Math.max(0, i))]!;
  for (let o = 0; o < out.length; o++) {
    const pos = (o * SOURCE_RATE) / VOICE_RATE;
    const i = Math.floor(pos);
    const frac = pos - i;
    // [1 2 1] / 4 around each source sample keeps what's above the new 8 kHz limit out.
    const a = (at(i - 1) + 2 * at(i) + at(i + 1)) / 4;
    const b = (at(i) + 2 * at(i + 1) + at(i + 2)) / 4;
    out[o] = clamp16(Math.round(a + (b - a) * frac));
  }
  return out;
}

/** Codes 16 kHz PCM as one self-contained ADPCM part. */
export function adpcmEncode(pcm: Int16Array): Uint8Array {
  const out = new Uint8Array(4 + Math.ceil(Math.max(0, pcm.length - 1) / 2));
  const first = pcm.length ? pcm[0]! : 0;
  let predicted = first;
  let index = 0;
  out[0] = first & 0xff;
  out[1] = (first >> 8) & 0xff;
  out[2] = index;
  out[3] = Math.max(0, pcm.length - 1) & 1;
  for (let i = 1; i < pcm.length; i++) {
    const step = STEPS[index]!;
    let diff = pcm[i]! - predicted;
    let code = 0;
    if (diff < 0) {
      code = 8;
      diff = -diff;
    }
    let delta = step >> 3;
    if (diff >= step) {
      code |= 4;
      diff -= step;
      delta += step;
    }
    if (diff >= step >> 1) {
      code |= 2;
      diff -= step >> 1;
      delta += step >> 1;
    }
    if (diff >= step >> 2) {
      code |= 1;
      delta += step >> 2;
    }
    predicted = clamp16(code & 8 ? predicted - delta : predicted + delta);
    index = Math.min(88, Math.max(0, index + INDEX_STEP[code & 7]!));
    const byte = 4 + ((i - 1) >> 1);
    out[byte] = (i - 1) & 1 ? out[byte]! | (code << 4) : code;
  }
  return out;
}

/** Decodes one part to samples in [-1, 1] at VOICE_RATE. */
export function adpcmDecode(part: Uint8Array): Float32Array {
  if (part.length < 4) return new Float32Array(0);
  const codes = Math.max(0, (part.length - 4) * 2 - (part[3]! & 1));
  const out = new Float32Array(1 + codes);
  let predicted = ((part[0]! | (part[1]! << 8)) << 16) >> 16;
  let index = Math.min(88, part[2]!);
  out[0] = predicted / 32768;
  for (let i = 0; i < codes; i++) {
    const byte = part[4 + (i >> 1)]!;
    const code = i & 1 ? byte >> 4 : byte & 0x0f;
    const step = STEPS[index]!;
    let delta = step >> 3;
    if (code & 4) delta += step;
    if (code & 2) delta += step >> 1;
    if (code & 1) delta += step >> 2;
    predicted = clamp16(code & 8 ? predicted - delta : predicted + delta);
    index = Math.min(88, Math.max(0, index + INDEX_STEP[code & 7]!));
    out[i + 1] = predicted / 32768;
  }
  return out;
}

/** Provider PCM bytes (24 kHz, 16-bit LE) → one coded part. */
export function encodeVoicePart(pcmBytes: Uint8Array): Uint8Array {
  const samples = new Int16Array(Math.floor(pcmBytes.byteLength / 2));
  const view = new DataView(pcmBytes.buffer, pcmBytes.byteOffset, samples.length * 2);
  for (let i = 0; i < samples.length; i++) samples[i] = view.getInt16(i * 2, true);
  return adpcmEncode(resampleTo16k(samples));
}

/**
 * Cuts the provider's PCM stream into coded parts of about `partBytes`. The provider's chunks
 * have any byte length; a part always ends on a whole 16-bit sample and the leftover bytes start
 * the next part (cut anywhere else, every later part was read one byte off and played as static).
 */
export class VoicePacker {
  private pending: Uint8Array[] = [];
  private pendingBytes = 0;

  constructor(private readonly partBytes = 24 * 1024) {}

  /** Adds a provider chunk; returns a coded part when enough has built up. */
  push(chunk: Uint8Array): Uint8Array | null {
    this.pending.push(chunk);
    this.pendingBytes += chunk.byteLength;
    return this.pendingBytes >= this.partBytes ? this.take() : null;
  }

  /** Codes what's waiting (the end of the speech); null when there's nothing to send. */
  take(): Uint8Array | null {
    const all = new Uint8Array(this.pendingBytes);
    let o = 0;
    for (const p of this.pending) {
      all.set(p, o);
      o += p.byteLength;
    }
    // Whole samples (2 bytes), in whole groups of three (the 24 → 16 kHz step is 3 : 2), so
    // the parts join up exactly.
    const even = all.length - (all.length % 6);
    this.pending = even < all.length ? [all.subarray(even)] : [];
    this.pendingBytes = all.length - even;
    return even ? encodeVoicePart(all.subarray(0, even)) : null;
  }
}
