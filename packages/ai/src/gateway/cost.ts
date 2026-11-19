import type { ModelPrice } from "../config/prices";
import type { Message, ToolSpec, Usage } from "../providers/types";

/**
 * Cost arithmetic in integer micro-dollars (1 USD = 1,000,000 µ$), so budgets add up exactly.
 * Prices are USD per 1M tokens, which is the same number as µ$ per token.
 */

export const MICROS_PER_USD = 1_000_000;

export const usdToMicros = (usd: number): number => Math.round(usd * MICROS_PER_USD);
export const microsToUsd = (micros: number): number => micros / MICROS_PER_USD;

/** Actual cost of a call. Uncached input (including cache writes) is billed at the input price. */
export function costMicros(usage: Usage, price: ModelPrice): number {
  const cached = Math.min(usage.cachedInputTokens, usage.inputTokens);
  const uncached = usage.inputTokens - cached;
  return Math.ceil(
    uncached * price.input + cached * price.cachedInput + usage.outputTokens * price.output,
  );
}

/**
 * A conservative per-image estimate: a page rendered at most 1,600 px on its long side, at high
 * detail, is billed as a few hundred to about 1,800 tokens depending on the model.
 */
export const IMAGE_TOKENS = 2_000;

/**
 * Conservative input-token estimate before a call (design.md "Gateway call sequence" 2): about
 * one token per 3 characters (English averages ~4, so this overestimates), plus a small overhead
 * per message and the tool schemas.
 */
export function estimateInputTokens(req: {
  instructions: string;
  messages: readonly Message[];
  tools?: readonly ToolSpec[];
  schemaJson?: string;
}): number {
  const chars = (s: string) => Math.ceil(s.length / 3);
  let tokens = chars(req.instructions) + 8;
  for (const m of req.messages) {
    tokens += 4;
    tokens +=
      m.role === "tool_call"
        ? chars(m.name) + chars(m.arguments)
        : m.role === "tool_result"
          ? chars(m.content)
          : chars(m.content) + (m.role === "user" ? (m.images?.length ?? 0) * IMAGE_TOKENS : 0);
  }
  for (const t of req.tools ?? [])
    tokens += chars(t.name + t.description + JSON.stringify(t.parameters));
  if (req.schemaJson) tokens += chars(req.schemaJson);
  return tokens;
}

/** Worst-case cost: every input token uncached and the full output allowance used. */
export function estimateCostMicros(
  inputTokens: number,
  maxOutputTokens: number,
  price: ModelPrice,
): number {
  return Math.ceil(inputTokens * price.input + maxOutputTokens * price.output);
}
