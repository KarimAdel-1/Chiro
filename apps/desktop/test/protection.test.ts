import { describe, expect, it } from "vitest";
import { meanDiff, protectionSelfCheck } from "../src/main/window/protection";

/** Spec 06 task 25.3: the screen-share self-check (Req 10, D9). */

const solid = (v: number, px = 1000) => new Uint8Array(px * 4).fill(v);

function deps(captures: (Uint8Array | null)[]) {
  const calls: boolean[] = [];
  return {
    calls,
    d: {
      setProtection: (on: boolean) => void calls.push(on),
      wait: async () => undefined,
      captureRegion: async () => captures.shift() ?? null,
    },
  };
}

describe("protection self-check", () => {
  it("passes when the window's area changes once protection is on, and leaves it on", async () => {
    const t = deps([solid(244), solid(20)]);
    expect(await protectionSelfCheck(t.d)).toEqual({ protected: true });
    expect(t.calls).toEqual([false, true, true]);
  });

  it("fails when the window is still captured, or when the screen can't be read", async () => {
    expect(await protectionSelfCheck(deps([solid(244), solid(244)]).d)).toEqual({
      protected: false,
    });
    const t = deps([null, null]);
    expect(await protectionSelfCheck(t.d)).toEqual({ protected: false });
    expect(t.calls.at(-1)).toBe(true);
  });

  it("measures the mean channel difference", () => {
    expect(meanDiff(solid(10), solid(40))).toBe(30);
    expect(meanDiff(new Uint8Array(), new Uint8Array())).toBe(0);
  });
});
