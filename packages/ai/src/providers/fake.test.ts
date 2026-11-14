import { describe, expect, it } from "vitest";
import { z } from "zod";
import { FakeLlmProvider, fakeEmbedding } from "./fake";
import { ProviderError, type ProviderRequest } from "./types";

const req = (over: Partial<ProviderRequest> = {}): ProviderRequest => ({
  model: "m-fast",
  instructions: "be brief",
  messages: [{ role: "user", content: "hi" }],
  maxOutputTokens: 100,
  ...over,
});
const signal = () => new AbortController().signal;

describe("FakeLlmProvider", () => {
  it("answers scripted steps in order and records the calls", async () => {
    const p = new FakeLlmProvider().script(
      { kind: "json", value: { ok: true } },
      { kind: "text", text: "plain" },
      { kind: "length", text: '{"cut' },
    );
    const a = await p.complete(
      req({ output: { name: "o", schema: z.object({ ok: z.boolean() }) } }),
      signal(),
    );
    expect(JSON.parse(a.text)).toEqual({ ok: true });
    expect(a.finish).toBe("stop");
    expect((await p.complete(req(), signal())).text).toBe("plain");
    expect((await p.complete(req(), signal())).finish).toBe("length");
    expect(p.calls).toHaveLength(3);
    expect(p.calls[0]!.output?.name).toBe("o");
    expect(p.remaining).toBe(0);
    await expect(p.complete(req(), signal())).rejects.toThrow(/no scripted response/);
  });

  it("returns tool calls with JSON-string arguments", async () => {
    const p = new FakeLlmProvider().script({
      kind: "tools",
      calls: [{ name: "lookup", arguments: { id: "r1" } }],
    });
    const res = await p.complete(req(), signal());
    expect(res.finish).toBe("tool_calls");
    expect(res.toolCalls).toEqual([{ callId: "call_1", name: "lookup", arguments: '{"id":"r1"}' }]);
  });

  it("throws scripted provider errors", async () => {
    const p = new FakeLlmProvider().script({ kind: "error", error: "rate_limit", status: 429 });
    const err = await p.complete(req(), signal()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe("rate_limit");
    expect((err as ProviderError).status).toBe(429);
  });

  it("matchers take precedence over the queue", async () => {
    const p = new FakeLlmProvider().script({ kind: "text", text: "queued" }).on(
      (r) => r.model === "m-advanced",
      (r) => ({ kind: "text", text: `matched ${r.model}` }),
    );
    expect((await p.complete(req({ model: "m-advanced" }), signal())).text).toBe(
      "matched m-advanced",
    );
    expect((await p.complete(req(), signal())).text).toBe("queued");
  });

  it("honours cancellation during simulated latency", async () => {
    const p = new FakeLlmProvider({ latencyMs: 5_000 }).script({ kind: "text", text: "late" });
    const ac = new AbortController();
    const pending = p.complete(req(), ac.signal);
    ac.abort();
    await expect(pending).rejects.toMatchObject({ kind: "aborted" });
  });

  it("streams text deltas then a done event with usage", async () => {
    const p = new FakeLlmProvider().script({
      kind: "text",
      text: "one two three",
      usage: { outputTokens: 3 },
    });
    const events = [];
    for await (const e of p.stream(req(), signal())) events.push(e);
    const text = events.flatMap((e) => (e.type === "text" ? [e.delta] : [])).join("");
    expect(text).toBe("one two three");
    expect(events.at(-1)).toMatchObject({ type: "done", usage: { outputTokens: 3 } });
  });

  it("embeds deterministically with unit-length vectors", async () => {
    const p = new FakeLlmProvider();
    const { vectors } = await p.embed(
      { model: "e", input: ["postgres indexing", "postgres indexing"], dimensions: 64 },
      signal(),
    );
    expect(vectors[0]).toEqual(vectors[1]);
    expect(vectors[0]).toHaveLength(64);
    expect(Math.hypot(...vectors[0]!)).toBeCloseTo(1, 6);
  });
});

describe("fakeEmbedding", () => {
  const dot = (a: number[], b: number[]) => a.reduce((s, x, i) => s + x * b[i]!, 0);
  it("puts texts with shared words closer than unrelated texts", () => {
    const q = fakeEmbedding("database indexing trade-offs");
    const near = fakeEmbedding("indexing a database table");
    const far = fakeEmbedding("quarterly marketing budget");
    expect(dot(q, near)).toBeGreaterThan(dot(q, far));
  });
});
