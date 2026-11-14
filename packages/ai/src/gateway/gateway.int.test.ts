import { randomUUID } from "node:crypto";
import {
  createDatabase,
  insertMembership,
  insertWorkspace,
  listLlmUsageForRun,
  insertWorkflowRun,
  upsertUser,
  withWorkspace,
  type WorkspaceContext,
} from "@ii/database";
import type {} from "@ii/database/testing/global-setup";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { z } from "zod";
import type { ModelConfig } from "../config/models";
import { FakeLlmProvider } from "../providers/fake";
import { BudgetHandle } from "./budget";
import { usdToMicros } from "./cost";
import { AiGateway } from "./gateway";
import { DbUsageLedger } from "./ledger";
import { ModelRouter } from "./router";

/** Spec 02 task 4 verify: the gateway writes real ledger rows, isolated by RLS (Req 3.1, 3.4). */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 2 });
const db = app.db;

const PRICES = {
  "m-fast": { input: 1, cachedInput: 0.1, output: 4 },
  "m-emb": { input: 0.02, cachedInput: 0.02, output: 0 },
};
const CONFIG: ModelConfig = {
  fast: { model: "m-fast", fallback: null },
  balanced: { model: "m-fast", fallback: null },
  advanced: { model: "m-fast", fallback: null },
  small: { model: "m-fast", fallback: null },
  embedding: { model: "m-emb", fallback: null },
};

async function workspace(tag: string): Promise<WorkspaceContext> {
  const userId = await upsertUser(db, { authProviderId: `test|${tag}`, email: `${tag}@test.dev` });
  const workspaceId = randomUUID();
  await withWorkspace(db, { workspaceId, userId }, async (s) => {
    await insertWorkspace(s, { name: tag, slug: tag });
    await insertMembership(s, { userId, role: "owner" });
  });
  return { workspaceId, userId };
}

let A: WorkspaceContext;
let B: WorkspaceContext;

beforeAll(async () => {
  const t = Date.now();
  A = await workspace(`gw-a${t}`);
  B = await workspace(`gw-b${t}`);
});

afterAll(async () => {
  await app.close();
});

describe("gateway → llm_usage", () => {
  it("records every attempt for the run, visible only in its workspace", async () => {
    const provider = new FakeLlmProvider().script(
      { kind: "error", error: "rate_limit", status: 429 },
      {
        kind: "json",
        value: { answer: "ok" },
        usage: { inputTokens: 500, cachedInputTokens: 100, outputTokens: 20 },
      },
    );
    const gateway = new AiGateway({
      provider,
      router: new ModelRouter(CONFIG, PRICES),
      ledger: new DbUsageLedger(db),
      backoff: { baseMs: 1, maxMs: 1 },
    });
    const run = await withWorkspace(db, A, (s) =>
      insertWorkflowRun(s, {
        type: "gw.test",
        idempotencyKey: randomUUID(),
        inputRef: {},
        budgetUsd: 0.1,
        reservedCostUsd: 0.1,
      }),
    );
    const budget = new BudgetHandle({ maxCostMicros: usdToMicros(0.1) });
    const out = await gateway.structured(
      {
        workspace: A,
        workflowRunId: run.id,
        agent: { id: "gw.agent", version: 1 },
        prompt: { id: "gw.prompt", version: 3, hash: "h3" },
        budget,
        signal: new AbortController().signal,
      },
      {
        tier: "fast",
        instructions: "json",
        messages: [{ role: "user", content: "q" }],
        schema: z.object({ answer: z.string() }),
        maxOutputTokens: 50,
      },
    );
    expect(out).toEqual({ answer: "ok" });

    const rows = await withWorkspace(db, A, (s) => listLlmUsageForRun(s, run.id));
    expect(rows.map((r) => [r.attempt, r.status, r.errorCode])).toEqual([
      [1, "error", "provider_rate_limit"],
      [2, "ok", null],
    ]);
    expect(rows[1]).toMatchObject({
      agentId: "gw.agent",
      promptVersion: 3,
      promptHash: "h3",
      tier: "fast",
      model: "m-fast",
      inputTokens: 500,
      cachedInputTokens: 100,
      outputTokens: 20,
    });
    // 400 × 1 + 100 × 0.1 + 20 × 4 = 490 µ$, the same as the in-memory budget.
    expect(rows[1]!.costUsd).toBeCloseTo(0.00049, 9);
    expect(budget.spentMicros).toBe(490);

    expect(await withWorkspace(db, B, (s) => listLlmUsageForRun(s, run.id))).toEqual([]);
  });
});
