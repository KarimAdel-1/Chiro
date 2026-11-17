import { describe, expect, it, vi } from "vitest";
import { BudgetHandle } from "./gateway/budget";
import { usdToMicros } from "./gateway/cost";
import { AiGateway } from "./gateway/gateway";
import { MemoryUsageLedger } from "./gateway/ledger";
import { ModelRouter } from "./gateway/router";
import { FakeLlmProvider } from "./providers/fake";
import { FakeSpeechProvider } from "./providers/fake-speech";
import { pcmDurationMs } from "./providers/speech";
import { FakeSttTokenMinter, loadSttTokenMinter } from "./stt";

/** Spec 06 task 5: speech through the gateway, the STT minter and the light `stt` entry. */

vi.mock("openai", () => {
  throw new Error("openai must not load in these tests");
});

const ws = { workspaceId: "00000000-0000-4000-8000-000000000001", userId: null };

function gateway(speech: FakeSpeechProvider, ledger = new MemoryUsageLedger()) {
  const router = new ModelRouter(
    {
      fast: { model: "m", fallback: null },
      balanced: { model: "m", fallback: null },
      advanced: { model: "m", fallback: null },
      small: { model: "m", fallback: null },
      embedding: { model: "m", fallback: null },
    },
    { m: { input: 1, cachedInput: 0.1, output: 4 } },
  );
  return {
    ledger,
    gw: new AiGateway({
      provider: new FakeLlmProvider(),
      router,
      ledger,
      speech: { provider: speech, model: "gpt-4o-mini-tts", voice: "marin" },
    }),
  };
}

function ctx(budgetUsd = 1) {
  return {
    workspace: ws,
    workflowRunId: null,
    agent: { id: "practice.voice", version: 1 },
    prompt: null,
    budget: new BudgetHandle({ maxCostMicros: usdToMicros(budgetUsd) }, {}, null, "test"),
    signal: new AbortController().signal,
  };
}

describe("AiGateway.speak", () => {
  it("streams PCM parts, charges by audio length and writes one ledger row with no text", async () => {
    const { gw, ledger } = gateway(new FakeSpeechProvider());
    const c = ctx();
    let bytes = 0;
    for await (const part of gw.speak(c, {
      text: "one two three four five six seven eight nine ten",
    }))
      bytes += part.byteLength;
    expect(pcmDurationMs(bytes)).toBe(3_000);
    expect(ledger.entries).toHaveLength(1);
    const row = ledger.entries[0]!;
    expect(row).toMatchObject({
      agentId: "practice.voice",
      tier: "speech",
      model: "gpt-4o-mini-tts",
      status: "ok",
    });
    expect(row.costUsd).toBeCloseTo((3 / 60) * 0.015, 6);
    expect(JSON.stringify(row)).not.toContain("three");
    expect(c.budget.spentMicros).toBe(Math.ceil(3_000 * ((0.015 * 1_000_000) / 60_000)));
  });

  it("refuses before calling the provider when the budget can't cover the worst case", async () => {
    const speech = new FakeSpeechProvider();
    const { gw } = gateway(speech);
    const it = gw.speak(ctx(0.000001), { text: "a long answer ".repeat(50) });
    await expect(it.next()).rejects.toMatchObject({ code: "BUDGET_EXCEEDED" });
    expect(speech.calls).toHaveLength(0);
  });

  it("records a failed call and throws a typed error", async () => {
    const { gw, ledger } = gateway(new FakeSpeechProvider({ fail: true }));
    await expect(async () => {
      for await (const _ of gw.speak(ctx(), { text: "hello" })) void _;
    }).rejects.toMatchObject({ code: "AI_PROVIDER_UNAVAILABLE" });
    expect(ledger.entries[0]).toMatchObject({ status: "error", costUsd: 0 });
  });
});

describe("@ii/ai/stt", () => {
  it("chooses fake, live or none from the environment", () => {
    expect(loadSttTokenMinter({ AI_FAKE: "1" })).toBeInstanceOf(FakeSttTokenMinter);
    expect(
      loadSttTokenMinter({ OPENAI_API_KEY: "k", STT_MODEL_REALTIME: "gpt-live-transcribe" }),
    ).not.toBeNull();
    expect(loadSttTokenMinter({ OPENAI_API_KEY: "k" })).toBeNull();
    expect(
      loadSttTokenMinter({ OPENAI_API_KEY: "k", STT_MODEL_REALTIME: "m", AI_DISABLED: "1" }),
    ).toBeNull();
    expect(loadSttTokenMinter({})).toBeNull();
  });

  it("mints fake tokens per channel that last at most 10 minutes and name no content", async () => {
    const m = new FakeSttTokenMinter();
    const t = await m.mint({ channel: "mic" });
    expect(t.mode).toBe("fake");
    expect(t.expiresAt.getTime() - Date.now()).toBeLessThanOrEqual(600_000);
    expect(m.minted).toEqual([{ channel: "mic" }]);
  });

  it("loads without the OpenAI SDK until a live token is minted", async () => {
    const stt = await import("./stt");
    expect(typeof stt.loadSttTokenMinter).toBe("function");
    const live = stt.loadSttTokenMinter({ OPENAI_API_KEY: "k", STT_MODEL_REALTIME: "m" })!;
    // The SDK is imported lazily: minting a live token is the first time it loads (mocked to throw).
    await expect(live.mint({ channel: "mic" })).rejects.toThrow(/mock/);
  });
});
