import { describe, expect, it } from "vitest";
import {
  VOICE_RATE,
  adpcmDecode,
  adpcmEncode,
  encodeVoicePart,
  resampleTo16k,
  VoicePacker,
} from "./voice-codec";

const tone = (rate: number, hz: number, ms: number, amp = 12_000) =>
  Int16Array.from({ length: Math.round((rate * ms) / 1000) }, (_, i) =>
    Math.round(amp * Math.sin((2 * Math.PI * hz * i) / rate)),
  );

describe("voice codec", () => {
  it("resamples 24 kHz to 16 kHz, two samples for every three", () => {
    expect(resampleTo16k(new Int16Array(24_000)).length).toBe(16_000);
  });

  it("keeps speech-range audio close to the original", () => {
    const pcm = tone(VOICE_RATE, 440, 500);
    const back = adpcmDecode(adpcmEncode(pcm));
    expect(back.length).toBe(pcm.length);
    let err = 0;
    let sig = 0;
    for (let i = 0; i < pcm.length; i++) {
      err += (back[i]! * 32768 - pcm[i]!) ** 2;
      sig += pcm[i]! ** 2;
    }
    // Signal-to-noise above 20 dB.
    expect(10 * Math.log10(sig / err)).toBeGreaterThan(20);
  });

  it("is a sixth of the provider's PCM, and each part decodes on its own", () => {
    const bytes = new Uint8Array(tone(24_000, 300, 1000).buffer);
    const part = encodeVoicePart(bytes);
    expect(part.length).toBeLessThan(bytes.length / 5.5);
    expect(adpcmDecode(part).length).toBe(16_000);
  });

  it("handles empty, one-sample and odd-length parts", () => {
    expect(adpcmDecode(adpcmEncode(new Int16Array(0))).length).toBe(1);
    expect(adpcmDecode(adpcmEncode(Int16Array.of(-1234)))[0]).toBeCloseTo(-1234 / 32768);
    expect(adpcmDecode(adpcmEncode(tone(VOICE_RATE, 200, 1))).length).toBeGreaterThan(0);
    expect(encodeVoicePart(new Uint8Array(3)).length).toBeGreaterThanOrEqual(4);
  });

  it("cuts odd-sized provider chunks on whole samples, so no part turns to static", () => {
    // Speech-like audio, 3 s at 24 kHz, sent in chunks of odd sizes like the provider's.
    const pcm = Int16Array.from({ length: 72_000 }, (_, i) =>
      Math.round(9_000 * Math.sin(i / 7) + 3_000 * Math.sin(i / 3)),
    );
    const bytes = new Uint8Array(pcm.buffer);
    const packer = new VoicePacker();
    const parts: Uint8Array[] = [];
    for (let o = 0, size = 1001; o < bytes.length; o += size, size = size === 1001 ? 2047 : 1001) {
      const part = packer.push(bytes.subarray(o, o + size));
      if (part) parts.push(part);
    }
    const last = packer.take();
    if (last) parts.push(last);
    expect(parts.length).toBeGreaterThan(3);
    const got = parts.flatMap((p) => Array.from(adpcmDecode(p)));
    const want = resampleTo16k(pcm);
    let sig = 0;
    let err = 0;
    for (let i = 0; i < Math.min(got.length, want.length); i++) {
      sig += want[i]! ** 2;
      err += (got[i]! * 32768 - want[i]!) ** 2;
    }
    expect(10 * Math.log10(sig / err)).toBeGreaterThan(15);
  });
});
