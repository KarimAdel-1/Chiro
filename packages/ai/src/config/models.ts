import { z } from "zod";
import { PRICES, type ModelPrice } from "./prices";

/**
 * Tier → model routing (spec 02 Req 1.2, ADR-006). Callers ask for a tier; which model serves it
 * is configuration (env), so models can change after the latency and quality evaluation without
 * code changes (spec.md §14 open decision 1).
 */
export const TIERS = ["fast", "balanced", "advanced", "small", "embedding"] as const;
export type Tier = (typeof TIERS)[number];

export type TierModel = { model: string; fallback: string | null };
export type ModelConfig = Readonly<Record<Tier, TierModel>>;

const ENV_NAME: Record<Tier, string> = {
  fast: "LLM_MODEL_FAST",
  balanced: "LLM_MODEL_BALANCED",
  advanced: "LLM_MODEL_ADVANCED",
  small: "LLM_MODEL_SMALL",
  embedding: "LLM_MODEL_EMBEDDING",
};

export class ModelConfigError extends Error {
  constructor(readonly problems: string[]) {
    super(`Invalid AI model configuration:\n${problems.map((p) => `  - ${p}`).join("\n")}`);
    this.name = "ModelConfigError";
  }
}

const name = z.string().trim().min(1);

/**
 * Read the tier map from env (`LLM_MODEL_<TIER>`, optional `LLM_MODEL_<TIER>_FALLBACK`) and check
 * that every configured model has a price, so a missing price fails at startup, not mid-run
 * (Req 3.3). Messages name variables and models only.
 */
export function loadModelConfig(
  env: Record<string, string | undefined> = process.env,
  prices: Readonly<Record<string, ModelPrice>> = PRICES,
): ModelConfig {
  const problems: string[] = [];
  const out = {} as Record<Tier, TierModel>;
  for (const tier of TIERS) {
    const key = ENV_NAME[tier];
    const model = name.safeParse(env[key]);
    const fallbackRaw = env[`${key}_FALLBACK`];
    const fallback = fallbackRaw?.trim() ? fallbackRaw.trim() : null;
    if (!model.success) {
      problems.push(`${key}: missing`);
      continue;
    }
    for (const m of [model.data, fallback]) {
      if (m && !prices[m]) problems.push(`${key}: no price for model "${m}" in config/prices.ts`);
    }
    if (fallback === model.data) problems.push(`${key}_FALLBACK: same as the primary model`);
    out[tier] = { model: model.data, fallback };
  }
  if (problems.length) throw new ModelConfigError(problems);
  return Object.freeze(out);
}
