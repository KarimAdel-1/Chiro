import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { speakerRole } from "../src/live/context";
import { TurnController, type Timers, type Turn } from "../src/live/turns";

/** Spec 06 task 7.5: turn end on a switch and on the client-measured gap (D8 revised). */

function fakeTimers() {
  let now = 0;
  const pending: { at: number; fn: () => void; id: number }[] = [];
  let id = 0;
  const timers: Timers = {
    set: (fn, ms) => {
      pending.push({ at: now + ms, fn, id: ++id });
      return id;
    },
    clear: (h) => {
      const i = pending.findIndex((p) => p.id === h);
      if (i >= 0) pending.splice(i, 1);
    },
  };
  const advance = (ms: number) => {
    now += ms;
    for (const p of [...pending].sort((a, b) => a.at - b.at))
      if (p.at <= now && pending.includes(p)) {
        pending.splice(pending.indexOf(p), 1);
        p.fn();
      }
  };
  return { timers, advance };
}

function controller(gapMs = 900) {
  const turns: Turn[] = [];
  const t = fakeTimers();
  const c = new TurnController({ gapMs, timers: t.timers, onTurn: (x) => turns.push(x) });
  return { c, turns, ...t };
}

const seg = (id: string, role: "interviewer" | "candidate", text: string, silenceMs: number) => ({
  segmentId: id,
  role,
  text,
  silenceMs,
});

describe("TurnController", () => {
  it("ends a turn at once when the final arrives after the gap (the usual case)", () => {
    const { c, turns } = controller();
    c.push(seg("a", "candidate", "I moved the order service to replicas", 1_050));
    expect(turns).toEqual([{ role: "candidate", segmentIds: ["a"], words: 7, reason: "gap" }]);
  });

  it("waits for the rest of the gap, and a new segment of the same speaker joins the turn", () => {
    const { c, turns, advance } = controller();
    c.push(seg("a", "candidate", "So last year I moved the service", 300));
    advance(500);
    expect(turns).toEqual([]);
    c.push(seg("b", "candidate", "and we added a queue for payments", 200)); // kept talking
    advance(650);
    expect(turns).toEqual([]);
    advance(100);
    expect(turns).toEqual([
      { role: "candidate", segmentIds: ["a", "b"], words: 14, reason: "gap" },
    ]);
  });

  it("holds the turn open when the speaker was talking again as the final was sent (D35)", () => {
    const { c, turns, advance } = controller();
    c.push(seg("a", "candidate", "We split the order service last spring", 0));
    advance(3_000); // the next piece is still being spoken and transcribed
    expect(turns).toEqual([]);
    c.push(seg("b", "candidate", "because deploys kept colliding", 1_100));
    expect(turns).toEqual([
      { role: "candidate", segmentIds: ["a", "b"], words: 11, reason: "gap" },
    ]);
  });

  it("ends a held turn after the hold if no other piece comes", () => {
    const { c, turns, advance } = controller();
    c.push(seg("a", "candidate", "We split the order service last spring", 0));
    advance(5_900);
    expect(turns).toEqual([]);
    advance(100);
    expect(turns).toMatchObject([{ segmentIds: ["a"], reason: "gap" }]);
  });

  it("ends the candidate's turn on a speaker switch", () => {
    const { c, turns } = controller();
    c.push(seg("a", "candidate", "We used read replicas for reporting", 100));
    c.push(seg("b", "interviewer", "Interesting, why replicas and not a cache?", 100));
    expect(turns[0]).toMatchObject({ role: "candidate", segmentIds: ["a"], reason: "switch" });
  });

  it("ignores turns under four words", () => {
    const { c, turns } = controller();
    c.push(seg("a", "candidate", "Yes, exactly.", 2_000));
    expect(turns).toEqual([]);
  });

  it("never loses or duplicates a segment under random timings (property)", () => {
    fc.assert(
      fc.property(
        fc.array(
          fc.record({
            role: fc.constantFrom("interviewer" as const, "candidate" as const),
            silence: fc.integer({ min: 0, max: 2_000 }),
            wait: fc.integer({ min: 0, max: 2_000 }),
          }),
          { minLength: 1, maxLength: 30 },
        ),
        (ops) => {
          const { c, turns, advance } = controller();
          ops.forEach((o, i) => {
            c.push(seg(`s${i}`, o.role, "one two three four five", o.silence));
            advance(o.wait);
          });
          c.flush();
          const ids = turns.flatMap((t) => t.segmentIds);
          expect(ids).toEqual(ops.map((_, i) => `s${i}`));
          for (const t of turns) expect(new Set(t.segmentIds).size).toBe(t.segmentIds.length);
        },
      ),
    );
  });
});

describe("speakerRole (in person, D29 manual labels)", () => {
  it("treats a line the interviewer labelled as theirs", () => {
    const none = new Map();
    expect(speakerRole({ channel: "mic", speaker: "candidate" }, none)).toBe("candidate");
    expect(speakerRole({ channel: "mic", speaker: "interviewer" }, none)).toBe("interviewer");
    expect(speakerRole({ channel: "mic", speaker: "pending" }, none)).toBe("other");
    expect(speakerRole({ channel: "system", speaker: "system" }, none)).toBe("candidate");
  });
});
