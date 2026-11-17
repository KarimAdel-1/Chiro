import fc from "fast-check";
import { describe, expect, it } from "vitest";
import { GenerationSlot } from "../src/live/generation";

/** Spec 06 task 29.3: at most one copilot generation runs at a time. */

describe("GenerationSlot", () => {
  it("property: under any sequence of starts and stops, at most one signal is live", () => {
    fc.assert(
      fc.property(fc.array(fc.constantFrom("start", "stop"), { maxLength: 60 }), (ops) => {
        const slot = new GenerationSlot();
        const signals: AbortSignal[] = [];
        for (const op of ops) {
          if (op === "start") signals.push(slot.start());
          else slot.stop();
          const live = signals.filter((s) => !s.aborted);
          if (live.length > 1) return false;
          // The live one, if any, is the latest start, and only if no stop came after it.
          if (live.length === 1 && live[0] !== signals.at(-1)) return false;
        }
        return true;
      }),
    );
  });

  it("aborts the running generation on stop", () => {
    const slot = new GenerationSlot();
    const a = slot.start();
    slot.stop();
    expect(a.aborted).toBe(true);
  });
});
