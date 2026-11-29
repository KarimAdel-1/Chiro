import type { ZodType } from "zod";

/**
 * Provider-neutral request/response shapes (spec 02 design, "Key interfaces"). Provider formats
 * never leak past the adapters in this folder.
 */

/** A page image for a vision-capable model (ADR-024): a base64 data URL, never a remote URL. */
export type ImageInput = { dataUrl: string; detail: "low" | "high" | "auto" };

export type Message =
  | { role: "system" | "assistant"; content: string }
  /** `images` follow the text, in order (CV OCR pages). */
  | {
      role: "user";
      content: string;
      images?: readonly ImageInput[];
      /** Prompt caching: the first this-many characters repeat across calls (cache point). */
      cacheBreakpointAt?: number;
    }
  /** A tool call the model made earlier (sent back so the model sees its own call). */
  | { role: "tool_call"; callId: string; name: string; arguments: string }
  | { role: "tool_result"; callId: string; content: string };

export type ToolSpec = {
  name: string;
  description: string;
  /** JSON Schema of the tool input (from the tool's Zod schema). */
  parameters: Record<string, unknown>;
};

export type ProviderRequest = {
  model: string;
  /** Stable instructions first (prompt caching, ADR-013). */
  instructions: string;
  messages: Message[];
  maxOutputTokens: number;
  /** Structured output: the provider asks for JSON matching this schema; the gateway validates. */
  output?: { name: string; schema: ZodType };
  /**
   * For reasoning models: how much hidden reasoning to do. Reasoning tokens are billed as output
   * and count against `maxOutputTokens`, so a small cap with heavy reasoning returns no text.
   */
  reasoningEffort?: ReasoningEffort;
  /** Provider processing tier for latency-critical live calls (spec 06 D27). */
  serviceTier?: "priority" | "default" | "flex";
  tools?: ToolSpec[];
  /**
   * Prompt caching (ADR-035): requests with the same key and the same beginning reuse the
   * provider's cache. The instructions and the stable start of the input are cache points.
   */
  cacheKey?: string;
};

export const REASONING_EFFORTS = ["none", "minimal", "low", "medium", "high"] as const;
export type ReasoningEffort = (typeof REASONING_EFFORTS)[number];

export type Usage = {
  inputTokens: number;
  /** Part of inputTokens served from the provider's prompt cache. */
  cachedInputTokens: number;
  /** Part of inputTokens written to the prompt cache (billed at the write price when one exists). */
  cacheWriteTokens: number;
  outputTokens: number;
};

export type ToolCall = { callId: string; name: string; arguments: string };

export type ProviderResponse = {
  model: string;
  /** Concatenated text output (the JSON for structured calls). */
  text: string;
  toolCalls: ToolCall[];
  finish: "stop" | "length" | "tool_calls" | "content_filter";
  usage: Usage;
};

export type ProviderStreamEvent =
  { type: "text"; delta: string } | { type: "done"; model: string; usage: Usage };

/**
 * Error classes the gateway's retry logic understands (design.md "Gateway call sequence" 4).
 * `status` is the HTTP status when there was one. No provider message is kept.
 */
export type ProviderErrorKind =
  | "rate_limit"
  | "timeout"
  | "server"
  | "connection"
  | "bad_request"
  | "auth"
  | "not_found"
  | "aborted"
  | "other";

export class ProviderError extends Error {
  constructor(
    readonly kind: ProviderErrorKind,
    readonly status?: number,
    readonly errorClass?: string,
  ) {
    super(`Provider error: ${kind}${status ? ` (${status})` : ""}`);
    this.name = "ProviderError";
  }
}

export interface LlmProvider {
  readonly name: string;
  complete(req: ProviderRequest, signal: AbortSignal): Promise<ProviderResponse>;
  stream(req: ProviderRequest, signal: AbortSignal): AsyncIterable<ProviderStreamEvent>;
  embed(
    req: { model: string; input: string[]; dimensions: number },
    signal: AbortSignal,
  ): Promise<{ vectors: number[][]; usage: Usage }>;
}

export const EMBEDDING_DIMENSIONS = 1536;
