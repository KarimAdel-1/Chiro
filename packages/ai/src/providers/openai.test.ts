import { describe, expect, it } from "vitest";
import { z } from "zod";
import { effortFor, explicitCaching, mapError, OpenAiProvider } from "./openai";
import { ProviderError, type ProviderRequest } from "./types";

/**
 * Contract tests for the OpenAI adapter against a mocked `fetch` (no network; the no-network
 * guard would block it anyway). Response bodies follow the Responses API shapes in openai 7.56.0.
 */

type Captured = { url: string; body: Record<string, unknown> };

function provider(respond: (c: Captured) => Response) {
  const captured: Captured[] = [];
  const fetchMock = (async (input: string | URL | Request, init?: RequestInit) => {
    const c = {
      url: String(input),
      body: JSON.parse(String(init?.body ?? "{}")) as Record<string, unknown>,
    };
    captured.push(c);
    if (init?.signal?.aborted) throw Object.assign(new Error("aborted"), { name: "AbortError" });
    return respond(c);
  }) as typeof fetch;
  return { p: new OpenAiProvider({ apiKey: "test-key", fetch: fetchMock }), captured };
}

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

const usage = {
  input_tokens: 120,
  input_tokens_details: { cached_tokens: 20 },
  output_tokens: 30,
  output_tokens_details: { reasoning_tokens: 0 },
  total_tokens: 150,
};

const responseBody = (output: unknown[], extra: Record<string, unknown> = {}) => ({
  id: "resp_1",
  object: "response",
  created_at: 0,
  model: "gpt-test-2026",
  status: "completed",
  output,
  usage,
  incomplete_details: null,
  ...extra,
});

const textItem = (text: string) => ({
  type: "message",
  id: "msg_1",
  role: "assistant",
  status: "completed",
  content: [{ type: "output_text", text, annotations: [] }],
});

const req = (over: Partial<ProviderRequest> = {}): ProviderRequest => ({
  model: "gpt-test-2026",
  instructions: "stable prefix",
  messages: [
    { role: "system", content: "policy" },
    { role: "user", content: "question" },
  ],
  maxOutputTokens: 200,
  ...over,
});
const signal = () => new AbortController().signal;

describe("explicit prompt caching support (ADR-035)", () => {
  it("is on for gpt-5.6 and later only", () => {
    expect(explicitCaching("gpt-6.1-sol")).toBe(true);
    expect(explicitCaching("gpt-6-luna")).toBe(true);
    expect(explicitCaching("gpt-5.6-luna")).toBe(true);
    expect(explicitCaching("gpt-5-nano")).toBe(false);
    expect(explicitCaching("gpt-5.4-mini")).toBe(false);
    expect(explicitCaching("text-embedding-3-small")).toBe(false);
  });
});

describe("OpenAiProvider.complete", () => {
  it("on gpt-5.6 and later: cache points after the instructions and the stable part (ADR-035)", async () => {
    const { p, captured } = provider(() => json(200, responseBody([textItem("ok")])));
    await p.complete(
      {
        model: "gpt-6.1-sol",
        instructions: "rules",
        messages: [{ role: "user", content: "role and plan|latest turn", cacheBreakpointAt: 14 }],
        maxOutputTokens: 50,
        cacheKey: "copilot.suggest",
      },
      signal(),
    );
    const body = captured[0]!.body;
    expect(body.prompt_cache_key).toBe("copilot.suggest");
    expect(body.prompt_cache_options).toEqual({ mode: "explicit" });
    expect(body.instructions).toBeUndefined();
    expect((body.input as unknown[])[0]).toEqual({
      role: "developer",
      content: [
        { type: "input_text", text: "rules", prompt_cache_breakpoint: { mode: "explicit" } },
      ],
    });
    expect((body.input as unknown[])[1]).toEqual({
      role: "user",
      content: [
        {
          type: "input_text",
          text: "role and plan|",
          prompt_cache_breakpoint: { mode: "explicit" },
        },
        { type: "input_text", text: "latest turn" },
      ],
    });
  });

  it("sends a no-retention Responses request and maps text + usage", async () => {
    const { p, captured } = provider(() => json(200, responseBody([textItem('{"ok":true}')])));
    const res = await p.complete(
      req({ output: { name: "agent_output", schema: z.object({ ok: z.boolean() }) } }),
      signal(),
    );

    expect(captured[0]!.url).toMatch(/\/responses$/);
    const body = captured[0]!.body;
    expect(body.store).toBe(false);
    expect(body.model).toBe("gpt-test-2026");
    expect(body.max_output_tokens).toBe(200);
    // A model without explicit prompt caching gets the plain shape (ADR-035).
    expect(body.instructions).toBe("stable prefix");
    expect(body.prompt_cache_options).toBeUndefined();
    expect(body.input).toEqual([
      { role: "developer", content: "policy" },
      { role: "user", content: "question" },
    ]);
    expect((body.text as { format: { type: string; name: string } }).format).toMatchObject({
      type: "json_schema",
      name: "agent_output",
    });

    expect(res).toEqual({
      model: "gpt-test-2026",
      text: '{"ok":true}',
      toolCalls: [],
      finish: "stop",
      usage: { inputTokens: 120, cachedInputTokens: 20, cacheWriteTokens: 0, outputTokens: 30 },
    });
  });

  it("maps tool definitions, tool round-trips and function_call output", async () => {
    const { p, captured } = provider(() =>
      json(
        200,
        responseBody([
          {
            type: "function_call",
            id: "fc_1",
            call_id: "call_9",
            name: "lookup",
            arguments: '{"id":"r1"}',
            status: "completed",
          },
        ]),
      ),
    );
    const res = await p.complete(
      req({
        messages: [
          { role: "user", content: "q" },
          { role: "tool_call", callId: "call_8", name: "lookup", arguments: "{}" },
          { role: "tool_result", callId: "call_8", content: '{"found":false}' },
        ],
        tools: [
          {
            name: "lookup",
            description: "Find a requirement",
            parameters: { type: "object", properties: {} },
          },
        ],
      }),
      signal(),
    );
    const body = captured[0]!.body;
    expect(body.tools).toEqual([
      {
        type: "function",
        name: "lookup",
        description: "Find a requirement",
        parameters: { type: "object", properties: {} },
        strict: false,
      },
    ]);
    expect((body.input as unknown[]).slice(1)).toEqual([
      { type: "function_call", call_id: "call_8", name: "lookup", arguments: "{}" },
      { type: "function_call_output", call_id: "call_8", output: '{"found":false}' },
    ]);
    expect(res.finish).toBe("tool_calls");
    expect(res.toolCalls).toEqual([{ callId: "call_9", name: "lookup", arguments: '{"id":"r1"}' }]);
  });

  it("sends reasoning effort only when set", async () => {
    const { p, captured } = provider(() => json(200, responseBody([textItem("{}")])));
    await p.complete(req({ reasoningEffort: "minimal" }), signal());
    await p.complete(req(), signal());
    expect(captured[0]!.body.reasoning).toEqual({ effort: "minimal" });
    expect(captured[1]!.body).not.toHaveProperty("reasoning");
  });

  it("sends the lowest accepted effort to models that refuse none (D34)", async () => {
    const { p, captured } = provider(() => json(200, responseBody([textItem("{}")])));
    await p.complete(req({ model: "gpt-5-nano", reasoningEffort: "none" }), signal());
    await p.complete(req({ model: "gpt-6-luna", reasoningEffort: "none" }), signal());
    expect(captured[0]!.body.reasoning).toEqual({ effort: "minimal" });
    expect(captured[1]!.body.reasoning).toEqual({ effort: "none" });
    expect(effortFor("gpt-5-mini-2025-08-07", "none")).toBe("minimal");
    expect(effortFor("gpt-5.1", "none")).toBe("none");
    expect(effortFor("gpt-5-nano", "low")).toBe("low");
  });

  it("reports truncation as finish=length", async () => {
    const { p } = provider(() =>
      json(
        200,
        responseBody([textItem('{"cut')], {
          status: "incomplete",
          incomplete_details: { reason: "max_output_tokens" },
        }),
      ),
    );
    expect((await p.complete(req(), signal())).finish).toBe("length");
  });

  it.each([
    [429, "rate_limit"],
    [500, "server"],
    [503, "server"],
    [408, "timeout"],
    [400, "bad_request"],
    [422, "bad_request"],
    [401, "auth"],
    [403, "auth"],
    [404, "not_found"],
  ] as const)("maps HTTP %i to %s without keeping the provider message", async (status, kind) => {
    const { p, captured } = provider(() =>
      json(status, {
        error: { message: "echo of candidate text", type: "x", code: null, param: null },
      }),
    );
    const err = await p.complete(req(), signal()).catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).kind).toBe(kind);
    expect((err as ProviderError).message).not.toContain("candidate");
    expect(captured).toHaveLength(1); // maxRetries 0: the gateway owns retries
  });

  it("maps cancellation to aborted", async () => {
    const { p } = provider(() => json(200, responseBody([textItem("x")])));
    const ac = new AbortController();
    ac.abort();
    const err = await p.complete(req(), ac.signal).catch((e: unknown) => e);
    expect((err as ProviderError).kind).toBe("aborted");
  });

  it("maps connection failures to connection", async () => {
    const { p } = provider(() => {
      throw new TypeError("fetch failed");
    });
    const err = await p.complete(req(), signal()).catch((e: unknown) => e);
    expect((err as ProviderError).kind).toBe("connection");
  });
});

describe("OpenAiProvider.stream", () => {
  it("yields text deltas then done with usage", async () => {
    const events = [
      {
        type: "response.output_text.delta",
        item_id: "msg_1",
        output_index: 0,
        content_index: 0,
        delta: "Hel",
        sequence_number: 1,
        logprobs: [],
      },
      {
        type: "response.output_text.delta",
        item_id: "msg_1",
        output_index: 0,
        content_index: 0,
        delta: "lo",
        sequence_number: 2,
        logprobs: [],
      },
      {
        type: "response.completed",
        response: responseBody([textItem("Hello")]),
        sequence_number: 3,
      },
    ];
    const sse = events.map((e) => `event: ${e.type}\ndata: ${JSON.stringify(e)}\n\n`).join("");
    const { p, captured } = provider(
      () => new Response(sse, { status: 200, headers: { "content-type": "text/event-stream" } }),
    );
    const out = [];
    for await (const e of p.stream(req(), signal())) out.push(e);
    expect(captured[0]!.body.stream).toBe(true);
    expect(captured[0]!.body.store).toBe(false);
    expect(out).toEqual([
      { type: "text", delta: "Hel" },
      { type: "text", delta: "lo" },
      {
        type: "done",
        model: "gpt-test-2026",
        usage: { inputTokens: 120, cachedInputTokens: 20, cacheWriteTokens: 0, outputTokens: 30 },
      },
    ]);
  });

  it("maps an HTTP error before the stream starts", async () => {
    const { p } = provider(() =>
      json(429, { error: { message: "slow down", type: "x", code: null, param: null } }),
    );
    const consume = async () => {
      for await (const _ of p.stream(req(), signal())) void _;
    };
    await expect(consume()).rejects.toMatchObject({ kind: "rate_limit" });
  });
});

describe("OpenAiProvider.embed", () => {
  it("requests float vectors at the given dimensions and returns them in input order", async () => {
    const { p, captured } = provider(() =>
      json(200, {
        object: "list",
        model: "emb-test",
        data: [
          { object: "embedding", index: 1, embedding: [0, 1] },
          { object: "embedding", index: 0, embedding: [1, 0] },
        ],
        usage: { prompt_tokens: 7, total_tokens: 7 },
      }),
    );
    const res = await p.embed({ model: "emb-test", input: ["a", "b"], dimensions: 2 }, signal());
    expect(captured[0]!.url).toMatch(/\/embeddings$/);
    expect(captured[0]!.body).toMatchObject({
      model: "emb-test",
      input: ["a", "b"],
      dimensions: 2,
      encoding_format: "float",
    });
    expect(res.vectors).toEqual([
      [1, 0],
      [0, 1],
    ]);
    expect(res.usage.inputTokens).toBe(7);
  });
});

describe("mapError", () => {
  it("passes ProviderError through and classifies unknown errors as other", () => {
    const pe = new ProviderError("server", 502);
    expect(mapError(pe)).toBe(pe);
    expect(mapError(new Error("boom")).kind).toBe("other");
    expect(mapError(Object.assign(new Error("x"), { name: "AbortError" })).kind).toBe("aborted");
  });
});
