import { FakeLlmProvider } from "@ii/ai/testing";
import {
  AiGateway,
  BudgetHandle,
  MemoryUsageLedger,
  ModelRouter,
  OpenAiProvider,
  PROMPTS_DIR,
  TIERS,
  loadModelConfig,
  loadPromptRegistry,
  usdToMicros,
  type ModelConfig,
} from "@ii/ai";
import type { EvalContext } from "./types";

/**
 * Build the evaluation context. Fixtures mode: the fake provider replays recorded responses at
 * zero cost, so CI never calls a paid provider (Req 11.4). Live mode: the configured OpenAI
 * models under an explicit budget; it is never run by CI or hooks.
 */

const FIXTURE_MODEL = "fixture";

export function fixturesContext(): { ctx: EvalContext; model: string } {
  const provider = new FakeLlmProvider();
  const config = Object.fromEntries(
    TIERS.map((t) => [t, { model: FIXTURE_MODEL, fallback: null }]),
  ) as ModelConfig;
  const gateway = new AiGateway({
    provider,
    router: new ModelRouter(config, { [FIXTURE_MODEL]: { input: 0, cachedInput: 0, output: 0 } }),
    ledger: new MemoryUsageLedger(),
    backoff: { baseMs: 1, maxMs: 1 },
  });
  return {
    ctx: {
      mode: "fixtures",
      gateway,
      prompts: loadPromptRegistry(PROMPTS_DIR),
      budget: new BudgetHandle({ maxCostMicros: 0 }, {}, null, "eval"),
      fixtures: provider,
    },
    model: FIXTURE_MODEL,
  };
}

export function liveContext(
  env: Record<string, string | undefined>,
  budgetUsd: number,
): { ctx: EvalContext; model: string } {
  if (!(budgetUsd > 0 && budgetUsd <= 5)) throw new Error("--budget must be between 0 and 5 USD");
  const apiKey = env.OPENAI_API_KEY;
  if (!apiKey) throw new Error("OPENAI_API_KEY is required for live evals");
  const config = loadModelConfig(env);
  const gateway = new AiGateway({
    provider: new OpenAiProvider({ apiKey }),
    router: new ModelRouter(config),
    ledger: new MemoryUsageLedger(),
  });
  return {
    ctx: {
      mode: "live",
      gateway,
      prompts: loadPromptRegistry(PROMPTS_DIR),
      budget: new BudgetHandle({ maxCostMicros: usdToMicros(budgetUsd) }, {}, null, "eval"),
      fixtures: null,
    },
    model: `small=${config.small.model}`,
  };
}
