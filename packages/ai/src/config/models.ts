import { z } from "zod";
import { REASONING_EFFORTS, type ReasoningEffort } from "../providers/types";
import { PRICES, type ModelPrice } from "./prices";

/**
 * Tier → model routing (spec 02 Req 1.2, ADR-006). Callers ask for a tier; which model serves it
 * is configuration (env), so models can change after the latency and quality evaluation without
 * code changes (spec.md §14 open decision 1).
 */
export const TIERS = ["fast", "balanced", "advanced", "small", "embedding", "vision"] as const;
export type Tier = (typeof TIERS)[number];
/**
 * Tiers that must be configured. `vision` (page images for the CV OCR fallback, ADR-024) is
 * optional: unset, it uses the `balanced` model, which reads images.
 */
const REQUIRED_TIERS = ["fast", "balanced", "advanced", "small", "embedding"] as const;
type RequiredTier = (typeof REQUIRED_TIERS)[number];

/**
 * `reasoningEffort` (env `LLM_REASONING_<TIER>`) is sent only when set: reasoning models bill
 * hidden reasoning as output tokens within `max_output_tokens`, and non-reasoning models reject
 * the parameter. Found in the spec 02 live check: `small` at the default effort spent the
 * classifier's whole output cap on reasoning and returned no text.
 */
export type TierModel = {
  model: string;
  fallback: string | null;
  /** Primary model only; the fallback may not be a reasoning model. */
  reasoningEffort?: ReasoningEffort | null;
};
export type ModelConfig = Readonly<Record<RequiredTier, TierModel> & { vision?: TierModel }>;

/** The model for a tier, with `vision` falling back to `balanced` when it isn't set. */
export function tierModel(config: ModelConfig, tier: Tier): TierModel {
  return tier === "vision" ? (config.vision ?? config.balanced) : config[tier];
}

const ENV_NAME: Record<Tier, string> = {
  fast: "LLM_MODEL_FAST",
  balanced: "LLM_MODEL_BALANCED",
  advanced: "LLM_MODEL_ADVANCED",
  small: "LLM_MODEL_SMALL",
  embedding: "LLM_MODEL_EMBEDDING",
  vision: "LLM_MODEL_VISION",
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
  const out = {} as Record<RequiredTier, TierModel> & { vision?: TierModel };
  for (const tier of TIERS) {
    const key = ENV_NAME[tier];
    const model = name.safeParse(env[key]);
    const fallbackRaw = env[`${key}_FALLBACK`];
    const fallback = fallbackRaw?.trim() ? fallbackRaw.trim() : null;
    if (!model.success) {
      if ((REQUIRED_TIERS as readonly string[]).includes(tier)) problems.push(`${key}: missing`);
      continue;
    }
    for (const m of [model.data, fallback]) {
      if (m && !prices[m]) problems.push(`${key}: no price for model "${m}" in config/prices.ts`);
    }
    if (fallback === model.data) problems.push(`${key}_FALLBACK: same as the primary model`);
    const effortKey = key.replace("LLM_MODEL_", "LLM_REASONING_");
    const effortRaw = env[effortKey]?.trim() || null;
    if (effortRaw && !(REASONING_EFFORTS as readonly string[]).includes(effortRaw)) {
      problems.push(`${effortKey}: must be one of ${REASONING_EFFORTS.join(", ")}`);
    }
    if (effortRaw && tier === "embedding")
      problems.push(`${effortKey}: embeddings have no reasoning`);
    out[tier] = {
      model: model.data,
      fallback,
      reasoningEffort: effortRaw as ReasoningEffort | null,
    };
  }
  if (problems.length) throw new ModelConfigError(problems);
  return Object.freeze(out);
}
