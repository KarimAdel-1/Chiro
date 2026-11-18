import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { canStart, initialLive, onServer, onTranscript } from "../src/renderer/live-state";

/** Spec 06 tasks 23.5 and 25: Start gating and the live reducer. */

const names = { candidate: "Maya Okafor", you: "You" };

describe("canStart (Req 9.5)", () => {
  const base = {
    mode: "video_call" as const,
    checks: { mic: true, system: true },
    consent: "confirmed" as const,
    screenShareWarning: false,
    warningAcknowledged: false,
  };
  it("needs every channel, a confirmed consent and an acknowledged warning", () => {
    expect(canStart(base)).toBe(true);
    expect(canStart({ ...base, checks: { mic: true, system: false } })).toBe(false);
    expect(canStart({ ...base, checks: null })).toBe(false);
    expect(canStart({ ...base, consent: null })).toBe(false);
    expect(canStart({ ...base, consent: "declined" })).toBe(false);
    expect(canStart({ ...base, screenShareWarning: true })).toBe(false);
    expect(canStart({ ...base, screenShareWarning: true, warningAcknowledged: true })).toBe(true);
    expect(canStart({ ...base, mode: "in_person", checks: { mic: true } })).toBe(true);
  });
});

describe("live reducer", () => {
  it("shows the app's own pieces, then swaps in the server's segment ID", () => {
    const id = randomUUID();
    let s = onTranscript(initialLive, { kind: "partial", channel: "system", text: "I led" }, names);
    expect(s.partial.system).toBe("I led");
    s = onTranscript(
      s,
      {
        kind: "final",
        seq: 1,
        channel: "system",
        speaker: "system",
        startMs: 0,
        endMs: 900,
        text: "I led the team.",
      },
      names,
    );
    expect(s.partial.system).toBe("");
    expect(s.lines).toMatchObject([{ id: "seq-1", who: "candidate", name: "Maya Okafor" }]);
    s = onServer(s, { type: "segment.ack", seq: 1, segmentId: id });
    expect(s.lines[0]!.id).toBe(id);
    s = onServer(s, {
      type: "transcript.updated",
      serverSeq: 3,
      segmentId: id,
      text: "I led a team.",
    });
    expect(s.lines[0]!.text).toBe("I led a team.");
  });

  it("marks in-person pieces as Speaker? until labelled (D29)", () => {
    const s = onTranscript(
      initialLive,
      {
        kind: "final",
        seq: 1,
        channel: "mic",
        speaker: "pending",
        startMs: 0,
        endMs: 900,
        text: "Hello.",
      },
      names,
    );
    expect(s.lines[0]).toMatchObject({ who: "other", name: "Speaker?", pending: true });
  });

  it("applies a corrected speaker from the server", () => {
    const id = randomUUID();
    let s = onTranscript(
      initialLive,
      {
        kind: "final",
        seq: 1,
        channel: "mic",
        speaker: "pending",
        startMs: 0,
        endMs: 900,
        text: "I led the team.",
      },
      names,
    );
    s = onServer(s, { type: "segment.ack", seq: 1, segmentId: id });
    s = onServer(
      s,
      { type: "transcript.updated", serverSeq: 2, segmentId: id, speaker: "candidate" },
      names,
    );
    expect(s.lines[0]).toMatchObject({ who: "candidate", name: "Maya Okafor", pending: false });
  });

  it("ends on a non-running session status", () => {
    expect(
      onServer(initialLive, { type: "session.status", serverSeq: 1, status: "syncing" } as never)
        .ended,
    ).toBe(true);
  });
});
