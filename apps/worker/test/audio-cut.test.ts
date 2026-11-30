import { describe, expect, it } from "vitest";
import { TURN_PIECES, cutPieces } from "../src/jobs/audio";

const RATE = 16_000;

/** 16 kHz PCM: `speech` spans get a 220 Hz tone, everything else silence. */
function track(totalMs: number, speech: [number, number][]): Int16Array {
  const pcm = new Int16Array(Math.round((totalMs / 1000) * RATE));
  for (const [a, b] of speech)
    for (let i = Math.round((a / 1000) * RATE); i < Math.round((b / 1000) * RATE); i++)
      pcm[i] = Math.round(8000 * Math.sin((2 * Math.PI * 220 * i) / RATE));
  return pcm;
}

describe("cutPieces", () => {
  // The interviewer's channel on a video call: two questions with the candidate talking between.
  const interviewer = track(40_000, [
    [1_000, 7_000],
    [16_000, 18_500],
    [31_000, 33_500],
  ]);

  it("on a video call's channel, makes one piece per turn with its own start time", () => {
    const pieces = cutPieces(interviewer, TURN_PIECES);
    expect(pieces).toHaveLength(3);
    // Each piece covers its own turn and doesn't reach into the next one.
    const turns: [number, number][] = [
      [1_000, 7_000],
      [16_000, 18_500],
      [31_000, 33_500],
    ];
    for (const [i, [start, end]] of turns.entries()) {
      expect(pieces[i]!.startMs).toBeLessThanOrEqual(start);
      expect(pieces[i]!.endMs).toBeGreaterThanOrEqual(end - 500);
      if (turns[i + 1]) expect(pieces[i]!.endMs).toBeLessThan(turns[i + 1]![0]);
    }
  });

  it("in person (default), keeps pieces of at least 20 s, so turns share a piece", () => {
    expect(cutPieces(interviewer).length).toBeLessThan(3);
  });
});
