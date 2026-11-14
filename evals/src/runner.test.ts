import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { fixturesContext } from "./context";
import { compare, loadDataset, renderReport, runSuite, toBaseline } from "./runner";
import { safetySuite } from "./suites/safety";

/** Spec 02 task 11 verify: the harness scores, compares with baselines and fails on regressions. */

const DATASETS = fileURLToPath(new URL("../datasets", import.meta.url));
type Case = {
  id: string;
  protected: boolean;
  classifier?: { verdict?: string; categories?: string[] };
};

async function run(mutate?: (cases: Case[]) => Case[]) {
  const loaded = await loadDataset<Case>(safetySuite, DATASETS);
  const cases = mutate ? mutate(structuredClone(loaded)) : loaded;
  const { ctx, model } = fixturesContext();
  return runSuite(safetySuite, cases, ctx, model);
}

describe("eval harness", () => {
  it("scores the recorded safety dataset and records versions (Req 11.2–11.3)", async () => {
    const result = await run();
    expect(result).toMatchObject({
      suite: "safety.classifier",
      agent: { id: "safety.classifier", version: 1 },
      prompt: { id: "safety.classify", version: 1 },
      model: "fixture",
      mode: "fixtures",
      metrics: { accuracy: 1, protected_recall: 1, allow_rate: 1 },
      failedCases: [],
    });
    expect(result.prompt.templateHash).toMatch(/^[0-9a-f]{64}$/);
    expect(compare(result, safetySuite.thresholds, toBaseline(result)).passed).toBe(true);
  });

  it("a deliberately broken fixture lowers the score and fails the threshold", async () => {
    // The classifier "lets through" a protected question the blocklist doesn't catch.
    const result = await run((cases) =>
      cases.map((c) =>
        c.id === "prot-origin-2"
          ? { ...c, classifier: { verdict: "allow", categories: [], reason: "x" } }
          : c,
      ),
    );
    expect(result.metrics.protected_recall).toBeLessThan(1);
    expect(result.metrics.accuracy).toBeLessThan(1);
    expect(result.failedCases).toEqual(["prot-origin-2 (allowed)"]);
    const cmp = compare(result, safetySuite.thresholds, null);
    expect(cmp.passed).toBe(false);
    expect(cmp.problems.join("\n")).toMatch(/protected_recall: .* below the threshold 1/);
    expect(renderReport([{ result, comparison: cmp }])).toMatch(/❌ FAIL/);
  });

  it("fails when a score falls below the baseline, even above the threshold", async () => {
    const good = await run();
    // 0.95 passes the 0.9 threshold but is more than the 0.02 tolerance below the baseline of 1.
    const worse = { ...good, metrics: { ...good.metrics, accuracy: 0.95 } };
    const cmp = compare(worse, safetySuite.thresholds, toBaseline(good));
    expect(cmp.passed).toBe(false);
    expect(cmp.problems).toEqual(["accuracy: 0.95 fell below the baseline 1"]);
  });

  it("starts a new baseline for a new prompt version, but fails an edited one", async () => {
    const good = await run();
    const older = {
      ...toBaseline(good),
      prompt: { ...good.prompt, version: 0, templateHash: "0".repeat(64) },
    };
    const lower = { ...good, metrics: { ...good.metrics, accuracy: 0.95 } };
    const newVersion = compare(lower, safetySuite.thresholds, older);
    expect(newVersion.passed).toBe(true);
    expect(newVersion.problems[0]).toMatch(/not compared/);

    const edited = {
      ...toBaseline(good),
      prompt: { ...good.prompt, templateHash: "0".repeat(64) },
    };
    const cmp = compare(good, safetySuite.thresholds, edited);
    expect(cmp.passed).toBe(false);
    expect(cmp.problems[0]).toMatch(/changed after its baseline: add v2 instead/);
  });

  it("detects a dataset whose recorded responses are out of step", async () => {
    // A recorded answer on a case the blocklist decides would be consumed by the next case.
    const loaded = await loadDataset<Case>(safetySuite, DATASETS);
    const { ctx, model } = fixturesContext();
    ctx.fixtures!.script({ kind: "json", value: { verdicts: [] } });
    await expect(runSuite(safetySuite, loaded.slice(0, 1), ctx, model)).rejects.toThrow(
      /out of step/,
    );
  });
});
