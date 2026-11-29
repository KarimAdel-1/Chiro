import { z } from "zod";

/**
 * Model prices in USD per 1M tokens (spec 02 Req 3.3). Costs in the ledger are computed from
 * this table, never taken from an observability tool (ADR-010).
 *
 * Source: OpenAI API pricing, standard tier, short context
 * (https://developers.openai.com/api/docs/pricing), checked 14 Nov 2026. Update this table in the
 * same change that adds a model to the configuration; startup fails for a model without a price.
 */
const Price = z.strictObject({
  input: z.number().nonnegative(),
  cachedInput: z.number().nonnegative(),
  output: z.number().nonnegative(),
});
export type ModelPrice = z.infer<typeof Price>;

const RAW: Record<string, ModelPrice> = {
  "gpt-6.1-sol": { input: 2.0, cachedInput: 0.1, output: 10.0 },
  "gpt-6.1-terra": { input: 1.0, cachedInput: 0.05, output: 5.0 },
  "gpt-6-luna": { input: 0.1, cachedInput: 0.01, output: 0.5 },
  "gpt-5.6-luna": { input: 0.2, cachedInput: 0.02, output: 1.2 },
  "gpt-5.4-mini": { input: 0.75, cachedInput: 0.075, output: 4.5 },
  "gpt-5.4-nano": { input: 0.2, cachedInput: 0.02, output: 1.25 },
  "gpt-5-mini": { input: 0.25, cachedInput: 0.025, output: 2.0 },
  "gpt-5-nano": { input: 0.05, cachedInput: 0.005, output: 0.4 },
  "gpt-4.1-mini": { input: 0.4, cachedInput: 0.1, output: 1.6 },
  // Embeddings bill input tokens only.
  "text-embedding-3-small": { input: 0.02, cachedInput: 0.02, output: 0 },
  "text-embedding-3-large": { input: 0.13, cachedInput: 0.13, output: 0 },
};

export const PRICES: Readonly<Record<string, ModelPrice>> = Object.freeze(
  z.record(z.string().min(1), Price).parse(RAW),
);

/** Price of a model, or undefined (startup validation makes this impossible for configured models). */
export function priceOf(model: string, table: Readonly<Record<string, ModelPrice>> = PRICES) {
  return table[model];
}

/**
 * Text-to-speech prices in USD per minute of generated audio (spec 06 Req 34.5). Source: OpenAI
 * API pricing, checked 17 Nov 2026 (gpt-4o-mini-tts, estimated cost per minute). The gateway
 * charges by the duration of the PCM it actually received.
 */
export const SPEECH_PRICES_PER_MINUTE: Readonly<Record<string, number>> = Object.freeze({
  "gpt-4o-mini-tts": 0.015,
  "gpt-4o-mini-tts-2025-12-15": 0.015,
  "tts-1": 0.015,
  "tts-1-hd": 0.03,
  fake: 0,
});

/**
 * File transcription prices in USD per minute of audio (ADR-032). Source: OpenAI API pricing,
 * checked 29 Nov 2026 (gpt-4o-transcribe $0.006/min; gpt-transcribe bills by duration, priced
 * the same until a published price differs). Charged by the duration of the audio sent.
 */
export const TRANSCRIBE_PRICES_PER_MINUTE: Readonly<Record<string, number>> = Object.freeze({
  "gpt-transcribe": 0.006,
  "gpt-4o-transcribe": 0.006,
  "gpt-4o-mini-transcribe": 0.003,
  fake: 0,
});
