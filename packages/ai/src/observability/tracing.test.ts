import { randomUUID } from "node:crypto";
import type { Scope } from "@ii/database";
import { InMemorySpanExporter, type ReadableSpan } from "@opentelemetry/sdk-trace";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { z } from "zod";
import type { ModelConfig } from "../config/models";
import { unlimitedBudget } from "../gateway/budget";
import { AiGateway } from "../gateway/gateway";
import { MemoryUsageLedger } from "../gateway/ledger";
import { ModelRouter } from "../gateway/router";
import { FakeLlmProvider } from "../providers/fake";
import { AgentRegistry } from "../registry/agents";
import { parsePromptFile, PromptRegistry } from "../registry/prompts";
import { ToolRegistry } from "../registry/tools";
import { AgentExecutor } from "../runtime/executor";
import { startTracing, tracingTarget, type TracingHandle } from "./setup";

/** Spec 02 task 10 verify: spans exist, nest, and carry no content (Req 10.1–10.3). */

const SECRET_CV = "CANDIDATE-CV-SECRET-7731";
const SECRET_OUT = "MODEL-OUTPUT-SECRET-4410";
const SECRET_TOOL = "TOOL-RESULT-SECRET-9002";

const exporter = new InMemorySpanExporter();
let handle: TracingHandle;

beforeAll(() => {
  handle = startTracing({ serviceName: "test", env: {}, exporter });
});
afterAll(async () => {
  await handle.shutdown();
});

const PRICES = { "m-fast": { input: 1, cachedInput: 0.1, output: 4 } };
const CONFIG: ModelConfig = {
  fast: { model: "m-fast", fallback: null },
  balanced: { model: "m-fast", fallback: null },
  advanced: { model: "m-fast", fallback: null },
  small: { model: "m-fast", fallback: null },
  embedding: { model: "m-fast", fallback: null },
};

describe("tracing", () => {
  it("chooses Langfuse, a generic OTLP collector, or nothing from env", () => {
    expect(tracingTarget({})).toBeNull();
    expect(
      tracingTarget({
        LANGFUSE_BASE_URL: "https://lf.example.com/",
        LANGFUSE_PUBLIC_KEY: "pk",
        LANGFUSE_SECRET_KEY: "",
      }),
    ).toBeNull();
    expect(
      tracingTarget({
        LANGFUSE_BASE_URL: "https://lf.example.com/",
        LANGFUSE_PUBLIC_KEY: "pk",
        LANGFUSE_SECRET_KEY: "sk",
      }),
    ).toEqual({
      kind: "langfuse",
      url: "https://lf.example.com/api/public/otel/v1/traces",
      headers: { Authorization: `Basic ${Buffer.from("pk:sk").toString("base64")}` },
    });
    expect(tracingTarget({ OTEL_EXPORTER_OTLP_ENDPOINT: "http://localhost:4318" })).toEqual({
      kind: "otlp",
      url: "http://localhost:4318/v1/traces",
      headers: {},
    });
  });

  it("records nested spans for an agent run with tools, with no content in any attribute", async () => {
    exporter.reset();
    const prompts = new PromptRegistry([
      parsePromptFile(
        `---\nid: t.p\nversion: 1\ndescription: d\nuntrusted: cv=cv\n---\nAnswer in JSON.\n<!-- input -->\n{{cv}}\n`,
        "t",
      ),
    ]);
    const tools = new ToolRegistry([
      {
        id: "t.lookup",
        description: "Look up.",
        input: z.object({ q: z.string() }),
        output: z.object({ text: z.string() }),
        permission: "roles.read",
        timeoutMs: 1_000,
        sideEffects: false,
        run: async () => ({ text: SECRET_TOOL }),
      },
    ]);
    const agents = new AgentRegistry(
      [
        {
          id: "t.agent",
          version: 1,
          description: "d",
          tier: "fast",
          prompt: { id: "t.p", version: 1 },
          input: z.object({ cv: z.object({ id: z.string(), text: z.string() }) }),
          output: z.object({ answer: z.string() }),
          tools: ["t.lookup"],
          maxIterations: 3,
          budget: { maxInputTokens: 10_000, maxOutputTokens: 100, maxCostUsd: 0.01 },
          timeoutMs: 5_000,
          retry: { maxAttempts: 2 },
          permissions: [],
        },
      ],
      { prompts, tools },
    );
    const provider = new FakeLlmProvider().script(
      { kind: "error", error: "rate_limit" },
      { kind: "tools", calls: [{ name: "t__lookup", arguments: { q: SECRET_CV } }] },
      { kind: "json", value: { answer: SECRET_OUT } },
    );
    const gateway = new AiGateway({
      provider,
      router: new ModelRouter(CONFIG, PRICES),
      ledger: new MemoryUsageLedger(),
      backoff: { baseMs: 1, maxMs: 1 },
    });
    const executor = new AgentExecutor({ gateway, agents, prompts, tools });
    const res = await executor.run(
      "t.agent",
      { cv: { id: "cv-1", text: `Experience: ${SECRET_CV}` } },
      {
        workspace: { workspaceId: randomUUID(), userId: null },
        role: "owner",
        workflowRunId: randomUUID(),
        budget: unlimitedBudget(),
        signal: new AbortController().signal,
        withScope: (fn) => fn({} as Scope),
      },
    );
    expect(res.output).toEqual({ answer: SECRET_OUT });

    const spans = exporter.getFinishedSpans();
    const names = spans.map((s) => s.name).sort();
    expect(names).toEqual(["agent.run", "llm.call", "llm.call", "llm.call", "tool.call"]);

    // Nesting: every llm.call and tool.call is a child of the agent.run span, in one trace.
    const agent = spans.find((s) => s.name === "agent.run")!;
    for (const s of spans.filter((x) => x !== agent)) {
      expect(s.parentSpanContext?.spanId, s.name).toBe(agent.spanContext().spanId);
      expect(s.spanContext().traceId).toBe(agent.spanContext().traceId);
    }
    const llm = spans.filter((s) => s.name === "llm.call").map((s) => s.attributes);
    // Attempts count per model turn: turn 1 retried once, turn 2 (after the tool) succeeded.
    expect(llm.map((a) => [a["ai.attempt"], a["ai.status"]])).toEqual([
      [1, "error"],
      [2, "ok"],
      [1, "ok"],
    ]);
    expect(llm[2]).toMatchObject({
      "ai.agent_id": "t.agent",
      "ai.tier": "fast",
      "ai.model": "m-fast",
    });

    // No content anywhere: not in attribute values, events or status messages (Req 10.3).
    const dump = (s: ReadableSpan) =>
      JSON.stringify({
        name: s.name,
        attributes: s.attributes,
        events: s.events,
        status: s.status,
      });
    for (const s of spans) {
      const text = dump(s);
      for (const secret of [SECRET_CV, SECRET_OUT, SECRET_TOOL])
        expect(text, s.name).not.toContain(secret);
      for (const key of Object.keys(s.attributes))
        expect(key.startsWith("ai.") || key === "service.name").toBe(true);
    }
  });
});
