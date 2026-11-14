import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import type { ModelConfig } from "../config/models";
import { isAiError, type AiErrorCode } from "../errors";
import { FakeLlmProvider } from "../providers/fake";
import { EMBEDDING_DIMENSIONS } from "../providers/types";
import { BudgetHandle, unlimitedBudget } from "./budget";
import { AiGateway, type CallContext } from "./gateway";
import { MemoryUsageLedger } from "./ledger";
import { ModelRouter } from "./router";

const PRICES = {
  "m-fast": { input: 1, cachedInput: 0.1, output: 4 },
  "m-fast-fb": { input: 2, cachedInput: 0.2, output: 8 },
  "m-bal": { input: 3, cachedInput: 0.3, output: 12 },
  "m-emb": { input: 0.02, cachedInput: 0.02, output: 0 },
};
const CONFIG: ModelConfig = {
  fast: { model: "m-fast", fallback: "m-fast-fb" },
  balanced: { model: "m-bal", fallback: null },
  advanced: { model: "m-bal", fallback: null },
  small: { model: "m-fast", fallback: null },
  embedding: { model: "m-emb", fallback: null },
};

function setup(opts: { latencyMs?: number } = {}) {
  const provider = new FakeLlmProvider(opts);
  const ledger = new MemoryUsageLedger();
  const gateway = new AiGateway({
    provider,
    router: new ModelRouter(CONFIG, PRICES),
    ledger,
    backoff: { baseMs: 1, maxMs: 1 },
    random: () => 0,
  });
  return { provider, ledger, gateway };
}

const ctx = (over: Partial<CallContext> = {}): CallContext => ({
  workspace: { workspaceId: randomUUID(), userId: null },
  workflowRunId: null,
  agent: { id: "test.agent", version: 2 },
  prompt: { id: "test.prompt", version: 1, hash: "abc" },
  budget: unlimitedBudget(),
  signal: new AbortController().signal,
  ...over,
});

const Out = z.object({ answer: z.string() });
const req = {
  tier: "fast" as const,
  instructions: "Answer in JSON.",
  messages: [{ role: "user" as const, content: "q" }],
  schema: Out,
  maxOutputTokens: 100,
};

async function code(p: Promise<unknown>): Promise<AiErrorCode | "none" | "other"> {
  try {
    await p;
    return "none";
  } catch (e) {
    return isAiError(e) ? e.code : "other";
  }
}

describe("AiGateway.structured", () => {
  it("routes the tier to its model and records a ledger row with tokens and cost (Req 1.2, 3.1)", async () => {
    const { provider, ledger, gateway } = setup();
    provider.script({
      kind: "json",
      value: { answer: "42" },
      usage: { inputTokens: 1_000, cachedInputTokens: 200, outputTokens: 50 },
    });
    const c = ctx();
    await expect(gateway.structured(c, req)).resolves.toEqual({ answer: "42" });
    expect(provider.calls[0]!.model).toBe("m-fast");
    expect(provider.calls[0]!.output?.name).toBe("output");
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({
      workspaceId: c.workspace.workspaceId,
      agentId: "test.agent",
      agentVersion: 2,
      promptId: "test.prompt",
      promptHash: "abc",
      tier: "fast",
      model: "m-fast",
      inputTokens: 1_000,
      cachedInputTokens: 200,
      outputTokens: 50,
      status: "ok",
      attempt: 1,
    });
    // 800 × 1 + 200 × 0.1 + 50 × 4 = 1,020 µ$
    expect(ledger.entries[0]!.costUsd).toBeCloseTo(0.00102, 9);
  });

  it("repairs invalid output once, sending the error summary back (Req 1.3)", async () => {
    const { provider, ledger, gateway } = setup();
    provider.script(
      { kind: "json", value: { wrong: true } },
      { kind: "json", value: { answer: "fixed" } },
    );
    await expect(gateway.structured(ctx(), req)).resolves.toEqual({ answer: "fixed" });
    expect(provider.calls).toHaveLength(2);
    const repair = provider.calls[1]!.messages;
    expect(repair.at(-2)).toEqual({ role: "assistant", content: '{"wrong":true}' });
    expect(repair.at(-1)).toMatchObject({ role: "user" });
    expect((repair.at(-1) as { content: string }).content).toMatch(/answer/);
    expect(ledger.entries.map((e) => e.attempt)).toEqual([1, 2]);
  });

  it("fails with AI_OUTPUT_INVALID after the repair also fails, including truncated output", async () => {
    const { provider, gateway } = setup();
    provider.script({ kind: "length", text: '{"answer":"cut' }, { kind: "text", text: "sorry" });
    expect(await code(gateway.structured(ctx(), req))).toBe("AI_OUTPUT_INVALID");
    expect(provider.calls).toHaveLength(2);
  });

  it("retries recoverable errors with backoff, recording each attempt (Req 1.4)", async () => {
    const { provider, ledger, gateway } = setup();
    provider.script(
      { kind: "error", error: "rate_limit", status: 429 },
      { kind: "error", error: "server", status: 503 },
      { kind: "json", value: { answer: "ok" } },
    );
    await expect(gateway.structured(ctx(), req)).resolves.toEqual({ answer: "ok" });
    expect(ledger.entries.map((e) => [e.attempt, e.status, e.errorCode, e.costUsd])).toEqual([
      [1, "error", "provider_rate_limit", 0],
      [2, "error", "provider_server", 0],
      [3, "ok", null, expect.any(Number)],
    ]);
  });

  it("does not retry invalid requests", async () => {
    const { provider, gateway } = setup();
    provider.script(
      { kind: "error", error: "bad_request", status: 400 },
      { kind: "json", value: { answer: "never" } },
    );
    expect(await code(gateway.structured(ctx(), req))).toBe("AI_PROVIDER_UNAVAILABLE");
    expect(provider.calls).toHaveLength(1);
  });

  it("sends the tier's reasoning effort to its primary model only", async () => {
    const provider = new FakeLlmProvider().script(
      { kind: "error", error: "server" },
      { kind: "json", value: { answer: "fb" } },
    );
    const gateway = new AiGateway({
      provider,
      router: new ModelRouter(
        { ...CONFIG, fast: { model: "m-fast", fallback: "m-fast-fb", reasoningEffort: "minimal" } },
        PRICES,
      ),
      ledger: new MemoryUsageLedger(),
      backoff: { baseMs: 1, maxMs: 1 },
    });
    await gateway.structured(ctx({ retry: { maxAttempts: 1 } }), req);
    expect(provider.calls.map((c) => [c.model, c.reasoningEffort])).toEqual([
      ["m-fast", "minimal"],
      ["m-fast-fb", undefined],
    ]);
  });

  it("tries the fallback model once after retries are exhausted (Req 1.5)", async () => {
    const { provider, gateway } = setup();
    provider.script(
      { kind: "error", error: "server" },
      { kind: "error", error: "server" },
      { kind: "error", error: "server" },
      { kind: "json", value: { answer: "from fallback" } },
    );
    await expect(gateway.structured(ctx(), req)).resolves.toEqual({ answer: "from fallback" });
    expect(provider.calls.map((c) => c.model)).toEqual(["m-fast", "m-fast", "m-fast", "m-fast-fb"]);
  });

  it("gives up with AI_PROVIDER_UNAVAILABLE when the tier has no fallback", async () => {
    const { provider, gateway } = setup();
    provider.script({ kind: "error", error: "connection" }, { kind: "error", error: "connection" });
    expect(
      await code(
        gateway.structured(ctx({ retry: { maxAttempts: 2 } }), { ...req, tier: "balanced" }),
      ),
    ).toBe("AI_PROVIDER_UNAVAILABLE");
    expect(provider.calls).toHaveLength(2);
  });

  it("times out an attempt and reports AI_TIMEOUT", async () => {
    const { provider, ledger, gateway } = setup({ latencyMs: 2_000 });
    provider.script({ kind: "json", value: { answer: "late" } });
    expect(
      await code(
        gateway.structured(ctx({ timeoutMs: 20, retry: { maxAttempts: 1 } }), {
          ...req,
          tier: "balanced",
        }),
      ),
    ).toBe("AI_TIMEOUT");
    expect(ledger.entries[0]?.errorCode).toBe("provider_timeout");
  });

  it("refuses before calling the provider when the budget can't cover the estimate (Req 2.4)", async () => {
    const { provider, ledger, gateway } = setup();
    provider.script({ kind: "json", value: { answer: "x" } });
    const budget = new BudgetHandle({ maxCostMicros: 100 }); // 100 output tokens × 4 µ$ alone = 400
    expect(await code(gateway.structured(ctx({ budget }), req))).toBe("BUDGET_EXCEEDED");
    expect(provider.calls).toHaveLength(0);
    expect(ledger.entries).toHaveLength(0);
    expect(budget.reservedMicros).toBe(0);
  });

  it("settles the budget to the actual cost", async () => {
    const { provider, gateway } = setup();
    provider.script({
      kind: "json",
      value: { answer: "x" },
      usage: { inputTokens: 10, cachedInputTokens: 0, outputTokens: 5 },
    });
    const budget = new BudgetHandle({ maxCostMicros: 1_000_000 });
    await gateway.structured(ctx({ budget }), req);
    expect(budget.spentMicros).toBe(10 * 1 + 5 * 4);
    expect(budget.reservedMicros).toBe(0);
  });

  it("stops before the call when the run is cancelled (Req 7.5)", async () => {
    const { provider, gateway } = setup();
    provider.script({ kind: "json", value: { answer: "x" } });
    const ac = new AbortController();
    ac.abort();
    expect(await code(gateway.structured(ctx({ signal: ac.signal }), req))).toBe("RUN_CANCELLED");
    expect(provider.calls).toHaveLength(0);
  });

  it("cancels a call in flight and doesn't retry it", async () => {
    const { provider, ledger, gateway } = setup({ latencyMs: 5_000 });
    provider.script(
      { kind: "json", value: { answer: "x" } },
      { kind: "json", value: { answer: "x" } },
    );
    const ac = new AbortController();
    const p = gateway.structured(ctx({ signal: ac.signal }), req);
    setTimeout(() => ac.abort(), 20);
    expect(await code(p)).toBe("RUN_CANCELLED");
    expect(provider.calls).toHaveLength(1);
    expect(ledger.entries[0]?.errorCode).toBe("RUN_CANCELLED");
  });
});

describe("AiGateway.step (tools)", () => {
  it("returns the tool calls when tools were offered", async () => {
    const { provider, gateway } = setup();
    provider.script({ kind: "tools", calls: [{ name: "lookup", arguments: { id: "r1" } }] });
    const res = await gateway.step(ctx(), {
      ...req,
      tools: [{ name: "lookup", description: "d", parameters: { type: "object" } }],
    });
    expect(res).toEqual({
      type: "tool_calls",
      calls: [{ callId: "call_1", name: "lookup", arguments: '{"id":"r1"}' }],
    });
    expect(provider.calls[0]!.tools?.[0]?.name).toBe("lookup");
  });
});

describe("AiGateway.stream (Req 1.6)", () => {
  it("yields text and records one ledger row", async () => {
    const { provider, ledger, gateway } = setup();
    provider.script({ kind: "text", text: "Hello there world" });
    let text = "";
    for await (const d of gateway.stream(ctx(), {
      tier: "fast",
      instructions: "i",
      messages: [],
      maxOutputTokens: 50,
    }))
      text += d;
    expect(text).toBe("Hello there world");
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({ status: "ok", attempt: 1 });
  });

  it("retries before the first delta", async () => {
    const { provider, gateway } = setup();
    provider.script({ kind: "error", error: "rate_limit" }, { kind: "text", text: "ok" });
    let text = "";
    for await (const d of gateway.stream(ctx(), {
      tier: "fast",
      instructions: "i",
      messages: [],
      maxOutputTokens: 50,
    }))
      text += d;
    expect(text).toBe("ok");
  });

  it("counts an abandoned stream at its reserved cost", async () => {
    const { provider, ledger, gateway } = setup();
    provider.script({ kind: "text", text: "one two three four" });
    const budget = new BudgetHandle({ maxCostMicros: 1_000_000 });
    for await (const d of gateway.stream(ctx({ budget }), {
      tier: "fast",
      instructions: "i",
      messages: [],
      maxOutputTokens: 50,
    })) {
      void d;
      break;
    }
    expect(ledger.entries).toHaveLength(1);
    expect(ledger.entries[0]).toMatchObject({
      status: "error",
      errorCode: "STREAM_ABANDONED",
      outputTokens: 50,
    });
    expect(budget.spentMicros).toBeGreaterThan(50 * 4);
    expect(budget.reservedMicros).toBe(0);
  });
});

describe("AiGateway.embed", () => {
  it("embeds in batches at the fixed dimension, one ledger row per batch", async () => {
    const { provider, ledger, gateway } = setup();
    const texts = Array.from({ length: 300 }, (_, i) => `text ${i}`);
    const vectors = await gateway.embed(ctx(), texts);
    expect(vectors).toHaveLength(300);
    expect(vectors[0]).toHaveLength(EMBEDDING_DIMENSIONS);
    expect(provider.embedCalls.map((c) => [c.model, c.input.length, c.dimensions])).toEqual([
      ["m-emb", 128, EMBEDDING_DIMENSIONS],
      ["m-emb", 128, EMBEDDING_DIMENSIONS],
      ["m-emb", 44, EMBEDDING_DIMENSIONS],
    ]);
    expect(ledger.entries.map((e) => [e.tier, e.promptId === "test.prompt"])).toEqual([
      ["embedding", true],
      ["embedding", true],
      ["embedding", true],
    ]);
  });
});
