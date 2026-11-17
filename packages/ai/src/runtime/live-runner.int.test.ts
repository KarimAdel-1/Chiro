import { randomUUID } from "node:crypto";
import {
  createDatabase,
  getWorkflowRun,
  insertMembership,
  insertWorkspace,
  setAiLimits,
  upsertUser,
  withWorkspace,
  schema,
  type WorkspaceContext,
} from "@ii/database";
import type {} from "@ii/database/testing/global-setup";
import { eq } from "drizzle-orm";
import fc from "fast-check";
import { afterAll, describe, expect, inject, it } from "vitest";
import { z } from "zod";
import type { ModelConfig } from "../config/models";
import { isAiError } from "../errors";
import type { BudgetHandle } from "../gateway/budget";
import { AiGateway } from "../gateway/gateway";
import { DbUsageLedger } from "../gateway/ledger";
import { ModelRouter } from "../gateway/router";
import { FakeLlmProvider } from "../providers/fake";
import { WorkflowRunner, type AnyWorkflowDefinition } from "./runner";

/** Spec 06 task 5.5: live runs on the real database with the fake provider (D13). */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 6 });
const db = app.db;

const PRICES = { "m-fast": { input: 1, cachedInput: 0.1, output: 4 } };
const CONFIG: ModelConfig = {
  fast: { model: "m-fast", fallback: null },
  balanced: { model: "m-fast", fallback: null },
  advanced: { model: "m-fast", fallback: null },
  small: { model: "m-fast", fallback: null },
  embedding: { model: "m-fast", fallback: null },
};
const LIMITS = { dailyCostLimitUsd: 5, monthlyCostLimitUsd: 50, maxConcurrentRuns: 10 };

const provider = new FakeLlmProvider().on(() => true, {
  kind: "json",
  value: { text: "ok" },
  usage: { inputTokens: 1_000, outputTokens: 500 },
});
const gateway = new AiGateway({
  provider,
  router: new ModelRouter(CONFIG, PRICES),
  ledger: new DbUsageLedger(db),
});

/** One model call per turn, charged to the turn's child budget. */
const liveWorkflow: AnyWorkflowDefinition = {
  type: "test.live",
  mode: "live",
  input: z.strictObject({ sessionId: z.uuid() }),
  budgetUsd: 0.02,
  maxConcurrency: 2,
  buildLive: (rt) => ({
    invoke: async (raw, config) => {
      const { budget } = raw as { input: unknown; budget: BudgetHandle };
      return gateway.structured(
        {
          workspace: rt.workspace,
          workflowRunId: rt.runId,
          agent: { id: "test.turn", version: 1 },
          prompt: null,
          budget,
          signal: config.signal ?? rt.signal,
          retry: { maxAttempts: 1 },
        },
        {
          tier: "fast",
          instructions: "Say ok.",
          messages: [{ role: "user", content: "turn" }],
          schema: z.object({ text: z.string() }),
          maxOutputTokens: 600,
        },
      );
    },
  }),
};
const jobWorkflow: AnyWorkflowDefinition = {
  type: "test.job",
  input: z.strictObject({}),
  budgetUsd: 0.1,
  maxConcurrency: 1,
};

let enqueued = 0;
const runner = new WorkflowRunner({
  db,
  workflows: [liveWorkflow, jobWorkflow],
  enqueue: async () => {
    enqueued++;
  },
  defaultLimits: LIMITS,
});

async function workspace(tag: string): Promise<WorkspaceContext> {
  const userId = await upsertUser(db, { authProviderId: `test|${tag}`, email: `${tag}@test.dev` });
  const workspaceId = randomUUID();
  await withWorkspace(db, { workspaceId, userId }, async (s) => {
    await insertWorkspace(s, { name: tag, slug: tag });
    await insertMembership(s, { userId, role: "owner" });
  });
  return { workspaceId, userId };
}

afterAll(async () => {
  await app.close();
});

describe("WorkflowRunner.startLive (D13)", () => {
  it("reserves the budget, runs turns without a job, re-attaches by key and deletes the run on finish", async () => {
    const ws = await workspace(`live${Date.now()}`);
    const key = randomUUID();
    const before = enqueued;
    const live = await runner.startLive(
      ws,
      "test.live",
      { sessionId: key },
      { idempotencyKey: key },
    );
    expect(enqueued).toBe(before);
    const row = await withWorkspace(db, ws, (s) => getWorkflowRun(s, live.runId));
    expect(row).toMatchObject({ status: "running", reservedCostUsd: 0.02 });

    await live.invoke({ turn: 1 }, new AbortController().signal, 0.01);
    const again = await runner.startLive(
      ws,
      "test.live",
      { sessionId: key },
      { idempotencyKey: key },
    );
    expect(again.runId).toBe(live.runId);
    expect(again.runtime.budget.spentMicros).toBe(live.runtime.budget.spentMicros);

    const { actualCostUsd } = await live.finish("succeeded");
    expect(actualCostUsd).toBeGreaterThan(0);
    await withWorkspace(db, ws, async (s) => {
      expect(await getWorkflowRun(s, live.runId)).toBeNull();
      expect(
        await s.tx
          .select()
          .from(schema.graphCheckpoints)
          .where(eq(schema.graphCheckpoints.threadId, live.runId)),
      ).toHaveLength(0);
      const usage = await s.tx.select().from(schema.llmUsage);
      expect(usage.length).toBeGreaterThan(0);
      expect(usage.every((u) => u.workflowRunId === null)).toBe(true);
    });
    // Finishing twice is harmless; a finished run can't take turns.
    await live.finish("succeeded");
    await expect(live.invoke({}, new AbortController().signal)).rejects.toMatchObject({
      code: "RUN_CANCELLED",
    });
  });

  it("keeps live and job workflows apart", async () => {
    const ws = await workspace(`kind${Date.now()}`);
    await expect(
      runner.startLive(ws, "test.job", {}, { idempotencyKey: "k" }),
    ).rejects.toMatchObject({
      code: "REGISTRY_INVALID",
    });
    await expect(
      runner.start(ws, "test.live", { sessionId: randomUUID() }, { idempotencyKey: "k" }),
    ).rejects.toMatchObject({
      code: "REGISTRY_INVALID",
    });
  });

  it("refuses over the workspace's spend limit", async () => {
    const ws = await workspace(`lim${Date.now()}`);
    await withWorkspace(db, ws, (s) =>
      setAiLimits(s, { dailyCostLimitUsd: 0.001, monthlyCostLimitUsd: 1, maxConcurrentRuns: 10 }),
    );
    const err = await runner
      .startLive(ws, "test.live", { sessionId: randomUUID() }, { idempotencyKey: randomUUID() })
      .catch((e: unknown) => e);
    expect(isAiError(err) && err.code).toBe("BUDGET_EXCEEDED");
  });

  it("never spends more than the run budget under random turn sequences (fast-check)", async () => {
    const ws = await workspace(`prop${Date.now()}`);
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.double({ min: 0.001, max: 0.03, noNaN: true }), { minLength: 1, maxLength: 8 }),
        async (turns) => {
          const key = randomUUID();
          const live = await runner.startLive(
            ws,
            "test.live",
            { sessionId: key },
            { idempotencyKey: key },
          );
          for (const turnBudget of turns) {
            await live.invoke({}, new AbortController().signal, turnBudget).catch((e: unknown) => {
              if (!isAiError(e) || e.code !== "BUDGET_EXCEEDED") throw e;
            });
          }
          const { actualCostUsd } = await live.finish("succeeded");
          expect(actualCostUsd).toBeLessThanOrEqual(0.02 + 1e-9);
        },
      ),
      { numRuns: 10 },
    );
  });
});
