import { describe, expect, it } from "vitest";
import { loadModelConfig, ModelConfigError } from "./models";
import { PRICES } from "./prices";

const ENV = {
  LLM_MODEL_FAST: "gpt-5-mini",
  LLM_MODEL_BALANCED: "gpt-6.1-terra",
  LLM_MODEL_ADVANCED: "gpt-6.1-sol",
  LLM_MODEL_SMALL: "gpt-5-nano",
  LLM_MODEL_EMBEDDING: "text-embedding-3-small",
};

describe("model configuration (spec 02 task 1.2)", () => {
  it("maps every tier from env, with optional fallbacks", () => {
    const cfg = loadModelConfig({ ...ENV, LLM_MODEL_BALANCED_FALLBACK: "gpt-5-mini" });
    expect(cfg.balanced).toEqual({
      model: "gpt-6.1-terra",
      fallback: "gpt-5-mini",
      reasoningEffort: null,
    });
    expect(cfg.fast).toEqual({ model: "gpt-5-mini", fallback: null, reasoningEffort: null });
    expect(Object.isFrozen(cfg)).toBe(true);
  });

  it("reads an optional reasoning effort per tier and validates it", () => {
    expect(loadModelConfig({ ...ENV, LLM_REASONING_SMALL: "minimal" }).small.reasoningEffort).toBe(
      "minimal",
    );
    expect(() => loadModelConfig({ ...ENV, LLM_REASONING_SMALL: "extreme" })).toThrow(
      /LLM_REASONING_SMALL: must be one of/,
    );
    expect(() => loadModelConfig({ ...ENV, LLM_REASONING_EMBEDDING: "low" })).toThrow(
      /embeddings have no reasoning/,
    );
  });

  it("fails at startup for a missing tier or a model without a price", () => {
    try {
      loadModelConfig({ ...ENV, LLM_MODEL_SMALL: "", LLM_MODEL_FAST: "gpt-unknown" });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(ModelConfigError);
      expect((e as ModelConfigError).problems).toEqual([
        'LLM_MODEL_FAST: no price for model "gpt-unknown" in config/prices.ts',
        "LLM_MODEL_SMALL: missing",
      ]);
    }
  });

  it("checks fallbacks too, and refuses a fallback equal to the primary", () => {
    expect(() => loadModelConfig({ ...ENV, LLM_MODEL_FAST_FALLBACK: "nope" })).toThrow(/nope/);
    expect(() => loadModelConfig({ ...ENV, LLM_MODEL_FAST_FALLBACK: "gpt-5-mini" })).toThrow(
      /same as the primary/,
    );
  });

  it("the price table is valid and non-negative", () => {
    for (const p of Object.values(PRICES)) {
      expect(p.input).toBeGreaterThanOrEqual(0);
      expect(p.output).toBeGreaterThanOrEqual(0);
      expect(p.cachedInput).toBeLessThanOrEqual(p.input);
    }
  });
});
