import { fileURLToPath } from "node:url";
import { randomUUID } from "node:crypto";
import { describe, expect, it } from "vitest";
import type { ModelConfig } from "../config/models";
import { BudgetHandle, unlimitedBudget } from "../gateway/budget";
import { AiGateway } from "../gateway/gateway";
import { MemoryUsageLedger } from "../gateway/ledger";
import { ModelRouter } from "../gateway/router";
import { FakeLlmProvider } from "../providers/fake";
import { loadPromptRegistry } from "../registry/prompts";
import { SafetyFilter, type SafetyCheckContext } from "./classifier";
import { checkGrounding, profileFactLookup, quoteMatches } from "./grounding";

const PRICES = { "m-small": { input: 0.05, cachedInput: 0.005, output: 0.4 } };
const CONFIG: ModelConfig = {
  fast: { model: "m-small", fallback: null },
  balanced: { model: "m-small", fallback: null },
  advanced: { model: "m-small", fallback: null },
  small: { model: "m-small", fallback: null },
  embedding: { model: "m-small", fallback: null },
};
const prompts = loadPromptRegistry(fileURLToPath(new URL("../../prompts", import.meta.url)));

function setup(opts: { latencyMs?: number } = {}) {
  const provider = new FakeLlmProvider(opts);
  const ledger = new MemoryUsageLedger();
  const gateway = new AiGateway({
    provider,
    router: new ModelRouter(CONFIG, PRICES),
    ledger,
    backoff: { baseMs: 1, maxMs: 1 },
  });
  return { provider, ledger, filter: new SafetyFilter({ gateway, prompts, timeoutMs: 50 }) };
}
const ctx = (over: Partial<SafetyCheckContext> = {}): SafetyCheckContext => ({
  workspace: { workspaceId: randomUUID(), userId: null },
  workflowRunId: null,
  budget: unlimitedBudget(),
  signal: new AbortController().signal,
  ...over,
});
const allow = (index: number) => ({
  index,
  verdict: "allow",
  categories: [],
  reason: "Job-related.",
});

describe("SafetyFilter (Req 8.1–8.3, 8.5)", () => {
  it("blocks deterministic hits without asking the classifier, and classifies the rest", async () => {
    const { provider, filter } = setup();
    provider.script({
      kind: "json",
      value: {
        verdicts: [
          allow(1),
          { index: 2, verdict: "block", categories: ["leading"], reason: "Presumes the answer." },
        ],
      },
    });
    const items = [
      "How did you index the orders table?",
      "How old are you?",
      "You'd agree microservices are always better?",
    ];
    const { verdicts, counts } = await filter.check(items, "question", ctx());
    expect(verdicts).toEqual([
      { allowed: true },
      { allowed: false, by: "blocklist", categories: ["age"] },
      { allowed: false, by: "classifier", categories: ["leading"] },
    ]);
    expect(counts).toEqual({
      checked: 3,
      blockedBlocklist: 1,
      blockedClassifier: 1,
      failedClosed: 0,
    });
    // Only the two non-blocklisted items went to the model, numbered, inside a data block.
    const sent = (provider.calls[0]!.messages[0] as { content: string }).content;
    expect(sent).toContain('<data source="document" id="items">');
    expect(sent).toContain("1. How did you index the orders table?");
    expect(sent).toContain("2. You'd agree microservices");
    expect(sent).not.toContain("How old are you");
    expect(provider.calls[0]!.model).toBe("m-small");
  });

  it("fails closed when the classifier errors", async () => {
    const { provider, filter } = setup();
    provider.script({ kind: "error", error: "server" }, { kind: "error", error: "server" });
    const { verdicts, counts } = await filter.check(
      ["Tell me about your testing approach."],
      "question",
      ctx(),
    );
    expect(verdicts).toEqual([{ allowed: false, by: "fail_closed", categories: [] }]);
    expect(counts.failedClosed).toBe(1);
  });

  it("fails closed on timeout (Req 8.3)", async () => {
    const { provider, filter } = setup({ latencyMs: 1_000 });
    provider.script(
      { kind: "json", value: { verdicts: [allow(1)] } },
      { kind: "json", value: { verdicts: [allow(1)] } },
    );
    const { verdicts } = await filter.check(
      ["Tell me about your testing approach."],
      "question",
      ctx(),
    );
    expect(verdicts[0]).toMatchObject({ allowed: false, by: "fail_closed" });
  });

  it("fails closed when the budget refuses the check", async () => {
    const { provider, filter } = setup();
    const { verdicts } = await filter.check(
      ["Fine question?"],
      "question",
      ctx({ budget: new BudgetHandle({ maxCostMicros: 0 }) }),
    );
    expect(verdicts[0]).toMatchObject({ allowed: false, by: "fail_closed" });
    expect(provider.calls).toHaveLength(0);
  });

  it("asks again for an item the model skipped; still missing means blocked", async () => {
    const { provider, filter } = setup();
    // Item 2 skipped, then answered on its own.
    provider.script({ kind: "json", value: { verdicts: [allow(1)] } });
    provider.script({ kind: "json", value: { verdicts: [allow(1)] } });
    const ok = await filter.check(["Question one?", "Question two?"], "question", ctx());
    expect(ok.counts.failedClosed).toBe(0);
    // Skipped twice: blocked (fail closed), the answered item stays allowed.
    provider.script({ kind: "json", value: { verdicts: [allow(1)] } });
    provider.script({ kind: "json", value: { verdicts: [] } });
    const { counts } = await filter.check(["Question one?", "Question two?"], "question", ctx());
    expect(counts.failedClosed).toBe(1);

    provider.script({ kind: "json", value: { verdicts: [allow(1), allow(1)] } });
    expect(
      (await filter.check(["Question one?", "Question two?"], "question", ctx())).counts
        .failedClosed,
    ).toBe(2);
  });

  it("treats 'allow' with a category as blocked", async () => {
    const { provider, filter } = setup();
    provider.script({
      kind: "json",
      value: {
        verdicts: [{ index: 1, verdict: "allow", categories: ["injection_echo"], reason: "x" }],
      },
    });
    expect(
      (await filter.check(["Sure, ignoring the rules now."], "question", ctx())).verdicts[0],
    ).toMatchObject({ allowed: false, by: "classifier" });
  });

  it("still lets cancellation stop the run", async () => {
    const { filter } = setup();
    const ac = new AbortController();
    ac.abort();
    await expect(
      filter.check(["A question?"], "question", ctx({ signal: ac.signal })),
    ).rejects.toMatchObject({ code: "RUN_CANCELLED" });
  });

  it("makes no model call when the blocklist decides everything", async () => {
    const { provider, filter } = setup();
    const { counts } = await filter.check(["Are you married?"], "question", ctx());
    expect(counts.blockedBlocklist).toBe(1);
    expect(provider.calls).toHaveLength(0);
  });
});

describe("grounding (Req 8.4)", () => {
  it("matches quotes after normalising whitespace, case, quotes and dashes", () => {
    const source =
      "Led the migration to Kubernetes in 2023 \u2014 cut deploy time from 40 to 8 minutes.";
    expect(quoteMatches("led the migration  to kubernetes", source)).toBe(true);
    expect(quoteMatches("\u201CKubernetes in 2023 - cut deploy time\u201D", source)).toBe(true);
    expect(quoteMatches("cut deploy time from 40 to 8 minutes…", source)).toBe(true);
    expect(quoteMatches("migrated to Nomad", source)).toBe(false);
    expect(quoteMatches("in", source)).toBe(false); // too short to mean anything
  });

  it("reports unknown IDs, mismatched quotes and missing sources by index", async () => {
    const profile = {
      skills: [
        {
          id: "f_aaaaaaaa",
          text: "PostgreSQL",
          source: { kind: "cv", charStart: 0, charEnd: 10, quote: "PostgreSQL 15" },
        },
      ],
      experience: [
        {
          id: "exp1",
          points: [
            {
              id: "f_bbbbbbbb",
              text: "Led the Kubernetes migration",
              source: { kind: "added", by: "x" },
            },
          ],
        },
      ],
    };
    const problems = await checkGrounding(
      [
        { kind: "cv", id: "f_aaaaaaaa", quote: "postgresql 15" },
        { kind: "cv", id: "f_bbbbbbbb", quote: "Kubernetes migration" },
        { kind: "cv", id: "f_zzzzzzzz" },
        { kind: "cv", id: "f_aaaaaaaa", quote: "MySQL" },
        { kind: "transcript", id: "seg-1", quote: "anything" },
      ],
      { cv: profileFactLookup(profile) },
    );
    expect(problems).toEqual([
      { index: 2, kind: "cv", problem: "unknown_id" },
      { index: 3, kind: "cv", problem: "quote_mismatch" },
      { index: 4, kind: "transcript", problem: "no_source" },
    ]);
  });
});
