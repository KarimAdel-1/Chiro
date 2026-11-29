import { describe, expect, it } from "vitest";
import {
  keywordEcho,
  liveSpeaker,
  mapTurns,
  timeTurns,
  transcriptBudgetUsd,
} from "./transcript-final";

describe("final transcript (ADR-032)", () => {
  const piece =
    "ماشي، خليني أسألك: جربتي قبل كده، عارفة concept الـBDD؟ آه، اللي هو الـbehavior development.";

  it("cuts the transcribed text where the speaker changes, keeping every word", () => {
    const turns = mapTurns(piece, [
      { speaker: "interviewer", text: "ماشي، خليني أسألك: جربتي قبل كده، عارفة concept الـBDD؟" },
      { speaker: "candidate", text: "آه، اللي هو الـbehavior development." },
    ]);
    expect(turns).toEqual([
      { speaker: "interviewer", text: "ماشي، خليني أسألك: جربتي قبل كده، عارفة concept الـBDD؟" },
      { speaker: "candidate", text: "آه، اللي هو الـbehavior development." },
    ]);
  });

  it("takes the words from the transcription even when the model's copy differs a little", () => {
    const turns = mapTurns(piece, [
      { speaker: "interviewer", text: "ماشي خليني اسألك جربتي قبل كدة عارفة concept BDD" },
      { speaker: "candidate", text: "اه اللي هو behavior development" },
    ])!;
    expect(turns.map((t) => t.text).join(" ")).toBe(piece);
    expect(turns[1]!.text.startsWith("آه")).toBe(true);
  });

  it("refuses a split that rewrote or dropped a lot of the text", () => {
    expect(mapTurns(piece, [{ speaker: "candidate", text: "BDD." }])).toBeNull();
  });

  it("merges neighbouring turns of the same speaker", () => {
    expect(
      mapTurns("one two three four", [
        { speaker: "candidate", text: "one two" },
        { speaker: "candidate", text: "three four" },
      ]),
    ).toEqual([{ speaker: "candidate", text: "one two three four" }]);
  });

  it("spots a piece that is only the keyword hints read back", () => {
    const keywords = ["React", "TypeScript", "Next.js", "GraphQL", "Playwright"];
    expect(keywordEcho("React & TypeScript. Next.js. GraphQL. Playwright.", keywords)).toBe(true);
    expect(
      keywordEcho(
        "كانت مشكلتي في Playwright في الـproject بتاعي، كنت بحتاج أفتح كذا tab",
        keywords,
      ),
    ).toBe(false);
  });

  it("falls back to the live label that covers most of the piece", () => {
    const live = [
      { startMs: 0, endMs: 4_000, speaker: "interviewer", text: "a" },
      { startMs: 4_000, endMs: 20_000, speaker: "candidate", text: "b" },
      { startMs: 20_000, endMs: 21_000, speaker: "pending", text: "c" },
    ];
    expect(liveSpeaker(live, 0, 21_000)).toBe("candidate");
    expect(liveSpeaker(live, 30_000, 40_000)).toBe("pending");
  });

  it("shares a piece's time between its turns by length", () => {
    const t = timeTurns({ startMs: 10_000, endMs: 20_000 }, [
      { speaker: "interviewer", text: "x".repeat(30) },
      { speaker: "candidate", text: "y".repeat(70) },
    ]);
    expect(t.map((x) => [x.startMs, x.endMs])).toEqual([
      [10_000, 13_000],
      [13_000, 20_000],
    ]);
  });
});

describe("final transcript budget", () => {
  it("follows the audio's length, capped at the workflow's budget", () => {
    const min = (m: number) => [{ startMs: 0, endMs: m * 60_000 }];
    expect(transcriptBudgetUsd(min(12))).toBe(0.61);
    expect(transcriptBudgetUsd(min(60))).toBe(2.05);
    expect(transcriptBudgetUsd(min(200))).toBe(3);
  });
});
