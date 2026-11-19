import { tierModel, type ModelConfig, type Tier } from "../config/models";
import { PRICES, type ModelPrice } from "../config/prices";
import type { ReasoningEffort } from "../providers/types";

/** Tier → model (+ fallback) with prices (spec 02 Req 1.2). Built once from validated config. */
export type Route = {
  tier: Tier;
  model: string;
  price: ModelPrice;
  fallback: { model: string; price: ModelPrice } | null;
  reasoningEffort: ReasoningEffort | null;
};

export class ModelRouter {
  constructor(
    private readonly config: ModelConfig,
    private readonly prices: Readonly<Record<string, ModelPrice>> = PRICES,
  ) {}

  resolve(tier: Tier): Route {
    const { model, fallback, reasoningEffort = null } = tierModel(this.config, tier);
    const price = this.prices[model];
    // loadModelConfig already guarantees prices; this guards hand-built configs in tests.
    if (!price) throw new Error(`No price for model configured for tier ${tier}`);
    const fbPrice = fallback ? this.prices[fallback] : undefined;
    if (fallback && !fbPrice) throw new Error(`No price for the fallback model of tier ${tier}`);
    return {
      tier,
      model,
      price,
      fallback: fallback && fbPrice ? { model: fallback, price: fbPrice } : null,
      reasoningEffort,
    };
  }
}
