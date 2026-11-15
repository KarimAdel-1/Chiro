import { randomUUID } from "node:crypto";
import {
  createDatabase,
  getWorkflowRun,
  insertKbDocument,
  insertMembership,
  insertWorkspace,
  listLlmUsageForRun,
  replaceKbChunks,
  setAiLimits,
  setKbDocumentStatus,
  upsertUser,
  withWorkspace,
  schema,
  type WorkspaceContext,
} from "@ii/database";
import type {} from "@ii/database/testing/global-setup";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { z } from "zod";
import type { ModelConfig } from "../config/models";
import { isAiError } from "../errors";
import { AiGateway } from "../gateway/gateway";
import { DbUsageLedger } from "../gateway/ledger";
import { ModelRouter } from "../gateway/router";
import { FakeLlmProvider, type FakeStep } from "../providers/fake";
import type { ProviderRequest } from "../providers/types";
import { AgentRegistry } from "../registry/agents";
import { PromptRegistry } from "../registry/prompts";
import { ToolRegistry } from "../registry/tools";
import { sampleAgents, SAMPLE_PROMPT, sampleWorkflow } from "./__fixtures__/sample-graph";
import { RlsCheckpointSaver } from "./checkpointer";
import { AgentExecutor } from "./executor";
import { WorkflowRunner } from "./runner";

/** Spec 02 task 8 verify: the workflow runtime on the real database with the fake provider. */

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
const DEFAULT_LIMITS = { dailyCostLimitUsd: 5, monthlyCostLimitUsd: 50, maxConcurrentRuns: 10 };

async function workspace(tag: string): Promise<WorkspaceContext & { documentId: string }> {
  const userId = await upsertUser(db, { authProviderId: `test|${tag}`, email: `${tag}@test.dev` });
  const workspaceId = randomUUID();
  const documentId = await withWorkspace(db, { workspaceId, userId }, async (s) => {
    await insertWorkspace(s, { name: tag, slug: tag });
    await insertMembership(s, { userId, role: "owner" });
    const doc = await insertKbDocument(s, {
      kind: "guideline",
      title: "Guide",
      sourceRef: "upload",
      contentHash: randomUUID(),
    });
    await replaceKbChunks(s, doc.id, [
      {
        ordinal: 0,
        text: "Ask for a concrete incident the candidate handled end to end.",
        sourceLocation: { charStart: 0, charEnd: 62 },
        contentHash: randomUUID(),
      },
      {
        ordinal: 1,
        text: "Probe how they measured the impact of their change.",
        sourceLocation: { charStart: 63, charEnd: 114 },
        contentHash: randomUUID(),
      },
    ]);
    await setKbDocumentStatus(s, doc.id, "ready");
    return doc.id;
  });
  return { workspaceId, userId, documentId };
}

/** A grounded point from the first chunk the prompt shows, plus one made-up citation. */
function answer(req: ProviderRequest): FakeStep {
  const content = (req.messages[0] as { content: string }).content;
  const chunkId = /\[([0-9a-f-]{36})\]/.exec(content)?.[1] ?? "none";
  return {
    kind: "json",
    value: {
      points: [
        { text: "Use a concrete incident.", chunkId, quote: "a concrete incident" },
        { text: "Invented.", chunkId: randomUUID(), quote: "never said" },
      ],
    },
    usage: { inputTokens: 300, cachedInputTokens: 0, outputTokens: 40 },
  };
}

const isAgent = (name: string) => (r: ProviderRequest) => r.output?.name === name.replace(".", "_");

function stack(
  opts: { latencyMs?: number; risks?: (n: number, req: ProviderRequest) => FakeStep } = {},
) {
  const provider = new FakeLlmProvider({ latencyMs: opts.latencyMs });
  const calls = { strengths: 0, risks: 0 };
  provider.on(isAgent("sample.strengths"), (req) => {
    calls.strengths++;
    return answer(req);
  });
  provider.on(isAgent("sample.risks"), (req) => {
    calls.risks++;
    return opts.risks ? opts.risks(calls.risks, req) : answer(req);
  });
  const prompts = new PromptRegistry([SAMPLE_PROMPT]);
  const tools = new ToolRegistry();
  const gateway = new AiGateway({
    provider,
    router: new ModelRouter(CONFIG, PRICES),
    ledger: new DbUsageLedger(db),
    backoff: { baseMs: 1, maxMs: 1 },
  });
  const executor = new AgentExecutor({
    gateway,
    agents: new AgentRegistry(sampleAgents, { prompts, tools }),
    prompts,
    tools,
  });
  const nodes: Record<string, number> = {};
  const queued: string[] = [];
  const runner = new WorkflowRunner({
    db,
    workflows: [sampleWorkflow(executor, { onNode: (n) => (nodes[n] = (nodes[n] ?? 0) + 1) })],
    enqueue: async (_s, p) => {
      queued.push(p.runId);
    },
    defaultLimits: DEFAULT_LIMITS,
    cancelPollMs: 20,
  });
  return { provider, calls, nodes, queued, runner };
}

async function channelValues(
  ws: WorkspaceContext,
  runId: string,
): Promise<Record<string, unknown>> {
  const tuple = await new RlsCheckpointSaver(db, ws, runId).getTuple({
    configurable: { thread_id: runId },
  });
  return (tuple?.checkpoint.channel_values ?? {}) as Record<string, unknown>;
}
const runOf = (ws: WorkspaceContext, id: string) =>
  withWorkspace(db, ws, (s) => getWorkflowRun(s, id));

let A: Awaited<ReturnType<typeof workspace>>;
let B: Awaited<ReturnType<typeof workspace>>;

beforeAll(async () => {
  const t = Date.now();
  A = await workspace(`wf-a${t}`);
  B = await workspace(`wf-b${t}`);
});

afterAll(async () => {
  await app.close();
});

describe("WorkflowRunner", () => {
  it("runs the sample graph: parallel agents → grounding → interrupt → approve → finish", async () => {
    const { runner, nodes, queued, calls } = stack();
    const { run, created } = await runner.start(
      A,
      "sample.review",
      { documentId: A.documentId },
      { idempotencyKey: randomUUID() },
    );
    expect(created).toBe(true);
    expect(queued).toEqual([run.id]);
    expect(run).toMatchObject({ status: "queued", budgetUsd: 0.1, reservedCostUsd: 0.1 });

    expect(await runner.execute(A, run.id)).toEqual({ status: "awaiting_human" });
    expect(nodes).toEqual({ load: 1, assess: 2, ground: 1, approve: 1 });
    expect(calls).toEqual({ strengths: 1, risks: 1 });
    const waiting = await runOf(A, run.id);
    expect(waiting).toMatchObject({ status: "awaiting_human", reservedCostUsd: 0.1 });

    await runner.resume(A, run.id, { approved: true });
    expect(await runner.execute(A, run.id)).toEqual({ status: "succeeded" });
    // Completed nodes didn't run again; the interrupted node re-ran with the answer.
    expect(nodes).toEqual({ load: 1, assess: 2, ground: 1, approve: 2, finish: 1 });

    const values = await channelValues(A, run.id);
    expect(values.decision).toBe("approved");
    expect(values.dropped).toBe(2); // one invented citation per agent
    expect((values.grounded as unknown[]).length).toBe(2);

    const done = await runOf(A, run.id);
    const ledger = await withWorkspace(db, A, (s) => listLlmUsageForRun(s, run.id));
    expect(ledger.map((l) => l.agentId).sort()).toEqual(["sample.risks", "sample.strengths"]);
    expect(done?.status).toBe("succeeded");
    expect(done?.reservedCostUsd).toBe(0);
    expect(done?.actualCostUsd).toBeCloseTo((2 * (300 * 1 + 40 * 4)) / 1e6, 9);
  });

  it("returns the existing run for the same idempotency key (Req 7.6)", async () => {
    const { runner, queued } = stack();
    const key = randomUUID();
    const first = await runner.start(
      A,
      "sample.review",
      { documentId: A.documentId },
      { idempotencyKey: key },
    );
    const second = await runner.start(
      A,
      "sample.review",
      { documentId: A.documentId },
      { idempotencyKey: key },
    );
    expect(second).toEqual({ run: first.run, created: false });
    expect(queued).toHaveLength(1);
    await runner.cancel(A, first.run.id);
  });

  it("resumes after a failed node without re-running completed nodes (Req 7.3)", async () => {
    // risks returns invalid output twice on its first run (no degrade for invalid output), then works.
    const { runner, nodes, calls } = stack({
      risks: (n, req) => (n <= 2 ? { kind: "json", value: { wrong: true } } : answer(req)),
    });
    const { run } = await runner.start(
      A,
      "sample.review",
      { documentId: A.documentId },
      { idempotencyKey: randomUUID() },
    );
    expect(await runner.execute(A, run.id)).toEqual({
      status: "failed",
      errorCode: "AI_OUTPUT_INVALID",
    });
    const failed = await runOf(A, run.id);
    expect(failed).toMatchObject({
      status: "failed",
      errorCode: "AI_OUTPUT_INVALID",
      reservedCostUsd: 0,
    });
    expect(calls).toEqual({ strengths: 1, risks: 2 });

    const requeued = await runner.resume(A, run.id);
    expect(requeued.status).toBe("queued");
    expect(requeued.reservedCostUsd).toBeCloseTo(0.1 - failed!.actualCostUsd, 6);
    expect(await runner.execute(A, run.id)).toEqual({ status: "awaiting_human" });
    // strengths finished before the failure: its result came from the checkpoint's pending writes.
    expect(calls).toEqual({ strengths: 1, risks: 3 });
    expect(nodes.load).toBe(1);
    await runner.cancel(A, run.id);
  });

  it("degrades a failing node to a labelled result instead of failing the run (Req 7.8)", async () => {
    const { runner } = stack({ risks: () => ({ kind: "error", error: "server", status: 503 }) });
    const { run } = await runner.start(
      A,
      "sample.review",
      { documentId: A.documentId },
      { idempotencyKey: randomUUID() },
    );
    expect(await runner.execute(A, run.id)).toEqual({ status: "awaiting_human" });
    const values = await channelValues(A, run.id);
    expect(values.degraded).toEqual(["sample.risks: not assessed (AI_PROVIDER_UNAVAILABLE)"]);
    expect(
      (values.points as { agentId: string }[]).every((p) => p.agentId === "sample.strengths"),
    ).toBe(true);
    await runner.cancel(A, run.id);
  });

  it("cancellation stops the run before its next model call (Req 7.5)", async () => {
    const { runner, provider, calls } = stack({ latencyMs: 400 });
    const { run } = await runner.start(
      A,
      "sample.review",
      { documentId: A.documentId },
      { idempotencyKey: randomUUID() },
    );
    const executing = runner.execute(A, run.id);
    await new Promise((r) => setTimeout(r, 150));
    expect((await runner.cancel(A, run.id))?.status).toBe("cancelled");
    expect(await executing).toEqual({ status: "cancelled", errorCode: "RUN_CANCELLED" });
    // The first agent's call was sent and cut off mid-flight (no answer produced); the second
    // agent never called the provider.
    expect(provider.calls).toHaveLength(1);
    expect(calls).toEqual({ strengths: 0, risks: 0 });
    expect(await runOf(A, run.id)).toMatchObject({ status: "cancelled", reservedCostUsd: 0 });
    await expect(runner.resume(A, run.id)).rejects.toMatchObject({ code: "RUN_NOT_RESUMABLE" });
  });

  it("refuses to start when the reservation would exceed the workspace's spend limit (Req 2.3)", async () => {
    const ws = await workspace(`wf-budget${Date.now()}`);
    await withWorkspace(db, ws, (s) =>
      setAiLimits(s, { dailyCostLimitUsd: 0.05, monthlyCostLimitUsd: 1, maxConcurrentRuns: 5 }),
    );
    const { runner, queued } = stack();
    const err = await runner
      .start(ws, "sample.review", { documentId: ws.documentId }, { idempotencyKey: "k" })
      .catch((e: unknown) => e);
    expect(isAiError(err, "BUDGET_EXCEEDED")).toBe(true);
    expect(queued).toEqual([]);
    const rows = await withWorkspace(db, ws, (s) => s.tx.select().from(schema.workflowRuns));
    expect(rows).toEqual([]);
  });

  it("concurrent starts respect max_concurrent_runs", async () => {
    const ws = await workspace(`wf-conc${Date.now()}`);
    await withWorkspace(db, ws, (s) =>
      setAiLimits(s, { dailyCostLimitUsd: 5, monthlyCostLimitUsd: 50, maxConcurrentRuns: 1 }),
    );
    const { runner } = stack();
    const results = await Promise.allSettled(
      [1, 2, 3].map((i) =>
        runner.start(
          ws,
          "sample.review",
          { documentId: ws.documentId },
          { idempotencyKey: `k${i}` },
        ),
      ),
    );
    expect(results.filter((r) => r.status === "fulfilled")).toHaveLength(1);
    const rejected = results.filter((r): r is PromiseRejectedResult => r.status === "rejected");
    expect(rejected.every((r) => isAiError(r.reason, "CONCURRENCY_LIMIT"))).toBe(true);
  });

  it("validates input and the workflow type", async () => {
    const { runner } = stack();
    await expect(
      runner.start(A, "sample.review", { documentId: "nope" }, { idempotencyKey: "x" }),
    ).rejects.toMatchObject({ code: "WORKFLOW_INPUT_INVALID" });
    await expect(runner.start(A, "no.such", {}, { idempotencyKey: "x" })).rejects.toMatchObject({
      code: "WORKFLOW_NOT_FOUND",
    });
  });

  it("ends a run of a workflow registered without a graph as WORKFLOW_UNAVAILABLE, budget released", async () => {
    const runner = new WorkflowRunner({
      db,
      workflows: [
        {
          type: "sample.startonly",
          input: z.strictObject({ documentId: z.uuid() }),
          budgetUsd: 0.2,
          maxConcurrency: 1,
        },
      ],
      enqueue: async () => {},
      defaultLimits: DEFAULT_LIMITS,
    });
    const { run } = await runner.start(
      A,
      "sample.startonly",
      { documentId: A.documentId },
      { idempotencyKey: randomUUID() },
    );
    expect(await runner.execute(A, run.id)).toEqual({
      status: "failed",
      errorCode: "WORKFLOW_UNAVAILABLE",
    });
    expect(await runOf(A, run.id)).toMatchObject({
      status: "failed",
      errorCode: "WORKFLOW_UNAVAILABLE",
      reservedCostUsd: 0,
    });
  });

  it("keeps checkpoints invisible to another workspace and to another run's saver", async () => {
    const { runner } = stack();
    const { run } = await runner.start(
      A,
      "sample.review",
      { documentId: A.documentId },
      { idempotencyKey: randomUUID() },
    );
    await runner.execute(A, run.id);
    const own = await withWorkspace(db, A, (s) => s.tx.select().from(schema.graphCheckpoints));
    expect(own.some((c) => c.threadId === run.id)).toBe(true);
    const other = await withWorkspace(db, B, (s) => s.tx.select().from(schema.graphCheckpoints));
    expect(other.some((c) => c.threadId === run.id)).toBe(false);
    expect(
      await new RlsCheckpointSaver(db, B, run.id).getTuple({ configurable: { thread_id: run.id } }),
    ).toBeUndefined();
    await expect(
      new RlsCheckpointSaver(db, A, randomUUID()).getTuple({ configurable: { thread_id: run.id } }),
    ).rejects.toThrow(/thread_id/);
    await runner.cancel(A, run.id);
  });
});
