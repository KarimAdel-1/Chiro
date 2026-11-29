import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import type {
  ResponseCreateParamsNonStreaming,
  ResponseInputItem,
  ResponseStreamEvent,
  Response as OpenAiResponse,
} from "openai/resources/responses/responses";
import type {
  LlmProvider,
  Message,
  ProviderRequest,
  ProviderResponse,
  ProviderStreamEvent,
  ReasoningEffort,
  Usage,
} from "./types";
import { ProviderError } from "./types";

/**
 * Models that refuse reasoning effort `none` (400 "Supported values are: 'minimal', 'low',
 * 'medium', and 'high'", gpt-5-nano, checked 18 Nov 2026). They get their lowest effort instead
 * of failing every live call (spec 06 D34). A per-model parameter map, as LiteLLM keeps one.
 */
const NO_NONE_EFFORT = /^gpt-5(-mini|-nano)?(-\d{4}-\d{2}-\d{2})?$/;

export function effortFor(model: string, effort: ReasoningEffort): ReasoningEffort {
  return effort === "none" && NO_NONE_EFFORT.test(model) ? "minimal" : effort;
}

/**
 * OpenAI adapter (Responses API, openai 7.56.0; calls as in .kiro/steering/ai-sdk.md). The only
 * file besides tests that imports the SDK. `maxRetries: 0`: the gateway owns retries and
 * fallback. Provider error messages are dropped (they can echo input); only the class and status
 * are kept.
 */
export class OpenAiProvider implements LlmProvider {
  readonly name = "openai";
  private readonly client: OpenAI;

  constructor(opts: {
    apiKey: string;
    timeoutMs?: number;
    baseURL?: string;
    fetch?: typeof fetch;
  }) {
    this.client = new OpenAI({
      apiKey: opts.apiKey,
      maxRetries: 0,
      timeout: opts.timeoutMs ?? 60_000,
      ...(opts.baseURL ? { baseURL: opts.baseURL } : {}),
      ...(opts.fetch ? { fetch: opts.fetch } : {}),
    });
  }

  private body(req: ProviderRequest): ResponseCreateParamsNonStreaming {
    return {
      model: req.model,
      // ADR-035: on models with explicit prompt caching, the instructions go first as a
      // developer message ending in a cache point, and the user message can carry a second one
      // after its stable part (OpenAI's default single point sits at the prompt's changing end,
      // so nothing was reused). Older models refuse these fields: they get the plain shape.
      ...(explicitCaching(req.model)
        ? {
            input: [
              {
                role: "developer",
                content: [{ type: "input_text", text: req.instructions, ...BREAKPOINT }],
              },
              ...toInput(req.messages, true),
            ] as ResponseInputItem[],
            prompt_cache_options: { mode: "explicit" as const },
          }
        : { instructions: req.instructions, input: toInput(req.messages, false) }),
      ...(req.cacheKey ? { prompt_cache_key: req.cacheKey } : {}),
      max_output_tokens: req.maxOutputTokens,
      // Never stored on the provider side (spec.md §10: provider no-retention terms).
      store: false,
      ...(req.reasoningEffort
        ? { reasoning: { effort: effortFor(req.model, req.reasoningEffort) } }
        : {}),
      ...(req.serviceTier ? { service_tier: req.serviceTier } : {}),
      ...(req.output
        ? { text: { format: zodTextFormat(req.output.schema, req.output.name) } }
        : {}),
      ...(req.tools?.length
        ? {
            tools: req.tools.map((t) => ({
              type: "function" as const,
              name: t.name,
              description: t.description,
              parameters: t.parameters,
              strict: false,
            })),
          }
        : {}),
    };
  }

  async complete(req: ProviderRequest, signal: AbortSignal): Promise<ProviderResponse> {
    let res: OpenAiResponse;
    try {
      res = await this.client.responses.create(this.body(req), { signal });
    } catch (err) {
      throw mapError(err);
    }
    const toolCalls = res.output
      .filter((o) => o.type === "function_call")
      .map((o) => ({ callId: o.call_id, name: o.name, arguments: o.arguments }));
    const finish = toolCalls.length
      ? "tool_calls"
      : res.incomplete_details?.reason === "max_output_tokens"
        ? "length"
        : res.incomplete_details?.reason === "content_filter"
          ? "content_filter"
          : "stop";
    return {
      model: res.model,
      text: res.output_text ?? "",
      toolCalls,
      finish,
      usage: toUsage(res.usage),
    };
  }

  async *stream(req: ProviderRequest, signal: AbortSignal): AsyncIterable<ProviderStreamEvent> {
    let stream: AsyncIterable<ResponseStreamEvent>;
    try {
      // `create` with `stream: true` returns the SDK's typed event stream (same events as
      // `responses.stream`, without the parse helper we don't need here).
      stream = await this.client.responses.create({ ...this.body(req), stream: true }, { signal });
    } catch (err) {
      throw mapError(err);
    }
    try {
      for await (const event of stream) {
        if (event.type === "response.output_text.delta") {
          if (event.delta) yield { type: "text", delta: event.delta };
        } else if (event.type === "response.completed") {
          yield { type: "done", model: event.response.model, usage: toUsage(event.response.usage) };
        }
      }
    } catch (err) {
      throw mapError(err);
    }
  }

  async embed(req: { model: string; input: string[]; dimensions: number }, signal: AbortSignal) {
    try {
      const res = await this.client.embeddings.create(
        {
          model: req.model,
          input: req.input,
          dimensions: req.dimensions,
          encoding_format: "float",
        },
        { signal },
      );
      return {
        vectors: [...res.data].sort((a, b) => a.index - b.index).map((d) => d.embedding),
        usage: {
          inputTokens: res.usage.prompt_tokens,
          cachedInputTokens: 0,
          cacheWriteTokens: 0,
          outputTokens: 0,
        },
      };
    } catch (err) {
      throw mapError(err);
    }
  }
}

/** Marks the end of a reusable prompt prefix (OpenAI explicit prompt caching). */
const BREAKPOINT = { prompt_cache_breakpoint: { mode: "explicit" as const } };

/** Split text at a cache point: the stable start (with the breakpoint), then the rest. */
function cachedText(text: string, at: number | undefined) {
  if (!at || at <= 0 || at >= text.length) return null;
  return [
    { type: "input_text" as const, text: text.slice(0, at), ...BREAKPOINT },
    { type: "input_text" as const, text: text.slice(at) },
  ];
}

/**
 * Explicit prompt-cache breakpoints exist for gpt-5.6 and later (OpenAI SDK docs for
 * `prompt_cache_options`); gpt-5-nano and other older models reject them with a 400.
 */
export function explicitCaching(model: string): boolean {
  const m = /^gpt-(\d+)(?:\.(\d+))?/.exec(model);
  if (!m) return false;
  const major = Number(m[1]);
  const minor = Number(m[2] ?? 0);
  return major > 5 || (major === 5 && minor >= 6);
}

function toInput(messages: Message[], cachePoints: boolean): ResponseInputItem[] {
  return messages.map((m): ResponseInputItem => {
    if (m.role === "tool_call") {
      return { type: "function_call", call_id: m.callId, name: m.name, arguments: m.arguments };
    }
    if (m.role === "tool_result") {
      return { type: "function_call_output", call_id: m.callId, output: m.content };
    }
    if (cachePoints && m.role === "user" && !m.images?.length) {
      const parts = cachedText(m.content, m.cacheBreakpointAt);
      if (parts) return { role: "user", content: parts } as ResponseInputItem;
    }
    if (m.role === "user" && m.images?.length) {
      return {
        role: "user",
        content: [
          { type: "input_text", text: m.content },
          ...m.images.map((i) => ({
            type: "input_image" as const,
            image_url: i.dataUrl,
            detail: i.detail,
          })),
        ],
      };
    }
    return { role: m.role === "system" ? "developer" : m.role, content: m.content };
  });
}

function toUsage(u: OpenAiResponse["usage"] | undefined): Usage {
  return {
    inputTokens: u?.input_tokens ?? 0,
    cachedInputTokens: u?.input_tokens_details?.cached_tokens ?? 0,
    cacheWriteTokens: u?.input_tokens_details?.cache_write_tokens ?? 0,
    outputTokens: u?.output_tokens ?? 0,
  };
}

/** Map SDK errors to retry classes (ai-sdk.md "errors → gateway retry classification"). */
export function mapError(err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  const cls = (err as { constructor?: { name?: string } } | null)?.constructor?.name;
  if (err instanceof OpenAI.APIUserAbortError) return new ProviderError("aborted", undefined, cls);
  if (err instanceof OpenAI.APIConnectionTimeoutError)
    return new ProviderError("timeout", undefined, cls);
  if (err instanceof OpenAI.APIConnectionError)
    return new ProviderError("connection", undefined, cls);
  if (err instanceof OpenAI.RateLimitError) return new ProviderError("rate_limit", 429, cls);
  if (err instanceof OpenAI.InternalServerError)
    return new ProviderError("server", (err as { status?: number }).status, cls);
  if (err instanceof OpenAI.AuthenticationError || err instanceof OpenAI.PermissionDeniedError) {
    return new ProviderError("auth", (err as { status?: number }).status, cls);
  }
  if (err instanceof OpenAI.NotFoundError) return new ProviderError("not_found", 404, cls);
  if (err instanceof OpenAI.APIError) {
    const status = err.status;
    if (status === 408) return new ProviderError("timeout", 408, cls);
    if (status && status >= 500) return new ProviderError("server", status, cls);
    return new ProviderError("bad_request", status, cls);
  }
  if ((err as { name?: string } | null)?.name === "AbortError")
    return new ProviderError("aborted", undefined, cls);
  return new ProviderError("other", undefined, cls);
}
