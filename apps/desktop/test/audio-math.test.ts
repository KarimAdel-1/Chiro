import fc from "fast-check";
import { describe, expect, it } from "vitest";
import {
  EnergyVad,
  HeadphonesDetector,
  LevelCheck,
  dbOf,
  isEcho,
  jaccard,
} from "../src/main/capture/audio-math";

/** Spec 06 task 23: VAD (D26, D8), the audio check (Req 9.2), echo and headphones (D28). */

const LOUD = -20;
const QUIET = -70;

describe("EnergyVad", () => {
  it("commits after 500 ms of silence and reports the silence since (D8, D26)", () => {
    const v = new EnergyVad();
    let t = 0;
    const step = (db: number) => v.push(db, 100, (t += 100));
    for (let i = 0; i < 10; i++) expect(step(LOUD)).toBeNull();
    for (let i = 0; i < 4; i++) expect(step(QUIET)).toBeNull();
    expect(step(QUIET)).toEqual({ startMs: 0, endMs: 1000 });
    expect(v.silenceMs(t)).toBe(500);
    expect(step(QUIET)).toBeNull();
  });

  it("doesn't commit on a pause shorter than 500 ms inside an answer", () => {
    const v = new EnergyVad();
    let t = 0;
    const seq = [...Array(5).fill(LOUD), ...Array(4).fill(QUIET), ...Array(5).fill(LOUD)];
    expect(seq.map((db) => v.push(db, 100, (t += 100))).filter(Boolean)).toEqual([]);
    expect(v.isSpeaking).toBe(true);
    expect(v.silenceMs(t)).toBe(0);
  });

  it("property: every commit is a non-empty span that ends before the next starts", () => {
    fc.assert(
      fc.property(fc.array(fc.boolean(), { maxLength: 300 }), (voiced) => {
        const v = new EnergyVad();
        let t = 0;
        const commits = voiced
          .map((on) => v.push(on ? LOUD : QUIET, 20, (t += 20)))
          .filter((c) => c !== null);
        return commits.every(
          (c, i) => c.endMs > c.startMs && (i === 0 || c.startMs >= commits[i - 1]!.endMs),
        );
      }),
    );
  });
});

describe("LevelCheck (Req 9.2)", () => {
  it("passes after 2 s above the floor and restarts the count on a drop", () => {
    const c = new LevelCheck();
    for (let i = 0; i < 15; i++) c.push(-30, 100);
    c.push(-80, 100);
    for (let i = 0; i < 19; i++) expect(c.push(-30, 100)).toBe(false);
    expect(c.push(-30, 100)).toBe(true);
    expect(c.push(-90, 100)).toBe(true);
  });
});

describe("echo (D28)", () => {
  it("drops a mic piece that repeats an overlapping system piece", () => {
    const sys = [{ startMs: 1000, endMs: 4000, text: "I led the checkout team for two years" }];
    expect(
      isEcho({ startMs: 1200, endMs: 4100, text: "led the checkout team for two years" }, sys),
    ).toBe(true);
    expect(isEcho({ startMs: 1200, endMs: 4100, text: "And how big was that team?" }, sys)).toBe(
      false,
    );
    expect(
      isEcho(
        { startMs: 20_000, endMs: 22_000, text: "I led the checkout team for two years" },
        sys,
      ),
    ).toBe(false);
    expect(jaccard("", "")).toBe(0);
  });
});

describe("HeadphonesDetector (D28)", () => {
  it("warns when the mic follows the system channel, and not with headphones", () => {
    const leak = new HeadphonesDetector();
    const sealed = new HeadphonesDetector();
    for (let i = 0; i < 100; i++) {
      const sys = i % 20 < 10 ? -25 : -75;
      leak.push(sys, sys === -25 ? -38 : -60);
      sealed.push(sys, -60 + (i % 3));
    }
    expect(leak.warn).toBe(true);
    expect(sealed.warn).toBe(false);
  });
});

describe("dbOf", () => {
  it("is about -6 dBFS for a half-scale square wave and very low for silence", () => {
    expect(dbOf(new Int16Array(240).fill(0x4000))).toBeCloseTo(-6.02, 1);
    expect(dbOf(new Int16Array(240))).toBeLessThan(-100);
  });
});
