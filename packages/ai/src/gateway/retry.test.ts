import { describe, expect, it } from "vitest";
import { ProviderError } from "../providers/types";
import { backoffMs, isRetryable, sleep } from "./retry";
import { parseStructured, repairInstruction } from "./structured";
import { z } from "zod";

describe("retry classification (Req 1.4)", () => {
  it("retries rate limits, timeouts, 5xx and connection errors only", () => {
    for (const k of ["rate_limit", "timeout", "server", "connection"] as const) {
      expect(isRetryable(new ProviderError(k))).toBe(true);
    }
    for (const k of ["bad_request", "auth", "not_found", "aborted", "other"] as const) {
      expect(isRetryable(new ProviderError(k))).toBe(false);
    }
    expect(isRetryable(new Error("x"))).toBe(false);
  });

  it("backs off exponentially with full jitter, capped", () => {
    const opts = { baseMs: 100, maxMs: 1_000 };
    expect(backoffMs(1, opts, () => 0.999)).toBe(99);
    expect(backoffMs(3, opts, () => 0.999)).toBe(399);
    expect(backoffMs(10, opts, () => 0.999)).toBe(999);
    expect(backoffMs(4, opts, () => 0)).toBe(0);
  });

  it("sleep ends early when the signal aborts", async () => {
    const ac = new AbortController();
    const p = sleep(10_000, ac.signal);
    ac.abort(new Error("stop"));
    await expect(p).rejects.toThrow("stop");
  });
});

describe("structured output parsing (Req 1.3)", () => {
  const schema = z.object({
    level: z.enum(["meets", "below"]),
    quotes: z.array(z.string()).min(1),
  });

  it("accepts valid JSON that matches", () => {
    expect(parseStructured('{"level":"meets","quotes":["a"]}', schema)).toEqual({
      ok: true,
      value: { level: "meets", quotes: ["a"] },
    });
  });

  it("summarises problems by path without echoing the output", () => {
    const res = parseStructured('{"level":"SECRET-CANDIDATE-TEXT","quotes":[]}', schema);
    expect(res.ok).toBe(false);
    if (res.ok) return;
    expect(res.summary).toMatch(/level/);
    expect(res.summary).toMatch(/quotes/);
    expect(res.summary).not.toContain("SECRET-CANDIDATE-TEXT");
    expect(repairInstruction(res.summary)).toMatch(/only valid JSON/);
  });

  it("reports invalid JSON", () => {
    expect(parseStructured("{not json", schema)).toEqual({
      ok: false,
      summary: "The response was not valid JSON.",
    });
  });
});
