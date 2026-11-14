import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase, type Database } from "./client";
import { withWorkspace, type Scope } from "./context";
import {
  aggregateUsage,
  workflowRunSummary,
  type UsageGroup,
  countActiveWorkflowRuns,
  deleteWorkflowRun,
  finishWorkflowRun,
  findWorkflowRunByKey,
  getAiLimits,
  getWorkflowRun,
  insertLlmUsage,
  insertWorkflowRun,
  listLlmUsageForRun,
  lockAiLimits,
  runLedgerCost,
  setAiLimits,
  spendSince,
  updateWorkflowRunStatus,
  type LlmUsageInput,
} from "./repositories/ai-runs";
import {
  deleteGraphThread,
  getCheckpoint,
  listCheckpoints,
  listWrites,
  putCheckpoint,
  putWrites,
} from "./repositories/graph-checkpoints";
import {
  countEmbeddedChunks,
  deleteKbDocument,
  EMBEDDING_DIMENSIONS,
  getCachedEmbeddings,
  getKbDocument,
  hasVectorColumns,
  insertKbDocument,
  listKbChunks,
  putCachedEmbeddings,
  replaceKbChunks,
  searchChunksByText,
  searchChunksByVector,
  setChunkEmbeddings,
  setKbDocumentStatus,
} from "./repositories/kb";
import { upsertUser } from "./repositories/lookups";
import { insertMembership } from "./repositories/memberships";
import { insertWorkspace } from "./repositories/workspaces";
import {
  embeddingCache,
  graphCheckpoints,
  graphWrites,
  kbChunks,
  kbDocuments,
  llmUsage,
  workflowRuns,
  workspaceAiLimits,
} from "./schema";

/** Spec 02 task 3.3: RLS and integrity for every AI table (Req 2.2, 3.4, 7.2, 9.1, 9.5). */

const urls = inject("db");
let app: ReturnType<typeof createDatabase>;
let db: Database;
let vector = false;

type Ws = { workspaceId: string; userId: string };
let A: Ws;
let B: Ws;

async function makeWorkspace(tag: string): Promise<Ws> {
  const userId = await upsertUser(db, { authProviderId: `test|${tag}`, email: `${tag}@test.dev` });
  const workspaceId = randomUUID();
  await withWorkspace(db, { workspaceId, userId }, async (s) => {
    await insertWorkspace(s, { name: `AI ${tag}`, slug: `ai-${tag}` });
    await insertMembership(s, { userId, role: "owner" });
  });
  return { workspaceId, userId };
}

const inWs = <T>(ws: Ws, fn: (s: Scope) => Promise<T>) => withWorkspace(db, ws, fn);

async function pgError(promise: Promise<unknown>): Promise<string> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "expected the query to fail").not.toBeNull();
  const cause = (err as { cause?: { message?: string } }).cause;
  return cause?.message ?? (err as Error).message;
}

const usage = (over: Partial<LlmUsageInput> = {}): LlmUsageInput => ({
  workflowRunId: null,
  agentId: "test.agent",
  agentVersion: 1,
  promptId: "test.prompt",
  promptVersion: 1,
  promptHash: "h",
  tier: "fast",
  model: "m-fast",
  inputTokens: 100,
  cachedInputTokens: 0,
  cacheWriteTokens: 0,
  outputTokens: 10,
  costUsd: 0.001,
  latencyMs: 5,
  status: "ok",
  errorCode: null,
  attempt: 1,
  ...over,
});

const unitVector = (hot: number): number[] => {
  const v = new Array<number>(EMBEDDING_DIMENSIONS).fill(0);
  v[hot] = 1;
  return v;
};

/** Seed one run with a checkpoint, a write and a ledger row, plus a ready KB document. */
async function seed(ws: Ws) {
  return inWs(ws, async (s) => {
    const run = await insertWorkflowRun(s, {
      type: "test.flow",
      idempotencyKey: randomUUID(),
      inputRef: { applicationId: randomUUID() },
      budgetUsd: 0.5,
      reservedCostUsd: 0.5,
    });
    await putCheckpoint(s, {
      threadId: run.id,
      checkpointNs: "",
      checkpointId: "0001",
      parentCheckpointId: null,
      checkpointType: "json",
      checkpoint: Buffer.from("{}"),
      metadataType: "json",
      metadata: Buffer.from("{}"),
    });
    await putWrites(
      s,
      [
        {
          threadId: run.id,
          checkpointNs: "",
          checkpointId: "0001",
          taskId: "t1",
          idx: 0,
          channel: "items",
          valueType: "json",
          value: Buffer.from("1"),
          taskPath: "",
        },
      ],
      "keep-first",
    );
    await insertLlmUsage(s, usage({ workflowRunId: run.id }));
    await setAiLimits(s, { dailyCostLimitUsd: 1, monthlyCostLimitUsd: 10, maxConcurrentRuns: 2 });
    const doc = await insertKbDocument(s, {
      kind: "question_bank",
      title: "Backend questions",
      sourceRef: "upload",
      contentHash: randomUUID(),
    });
    await replaceKbChunks(s, doc.id, [
      {
        ordinal: 0,
        text: "Explain database indexing trade-offs",
        sourceLocation: { charStart: 0, charEnd: 36 },
        contentHash: `c-${doc.id}`,
      },
    ]);
    await setKbDocumentStatus(s, doc.id, "ready");
    return { run, doc };
  });
}

let seededA: Awaited<ReturnType<typeof seed>>;
let seededB: Awaited<ReturnType<typeof seed>>;

beforeAll(async () => {
  app = createDatabase(urls.appUrl, { max: 2 });
  db = app.db;
  vector = await db.transaction((tx) => hasVectorColumns(tx));
  const t = Date.now();
  A = await makeWorkspace(`ai-a${t}`);
  B = await makeWorkspace(`ai-b${t}`);
  seededA = await seed(A);
  seededB = await seed(B);
});

afterAll(async () => {
  await app?.close();
});

const AI_TABLES = [
  workflowRuns,
  llmUsage,
  workspaceAiLimits,
  graphCheckpoints,
  graphWrites,
  kbDocuments,
  kbChunks,
  embeddingCache,
];

describe("AI tables: row-level security", () => {
  it("every public table with a workspace_id column has RLS enabled and a policy", async () => {
    const mig = createDatabase(urls.migrationUrl, { max: 1 });
    const res = await mig.db.execute<{ table: string; rls: boolean; policies: number }>(sql`
      SELECT c.relname AS table, c.relrowsecurity AS rls,
             (SELECT count(*)::int FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relkind = 'r'
        AND EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = c.oid
                    AND a.attname = 'workspace_id' AND NOT a.attisdropped)`);
    await mig.close();
    const names = res.rows.map((r) => r.table);
    for (const t of [
      "workflow_runs",
      "llm_usage",
      "graph_checkpoints",
      "kb_chunks",
      "embedding_cache",
    ]) {
      expect(names).toContain(t);
    }
    const unprotected = res.rows.filter((r) => !r.rls || r.policies === 0).map((r) => r.table);
    expect(unprotected).toEqual([]);
  });

  it("returns no rows without a workspace context", async () => {
    for (const table of AI_TABLES) expect(await db.select().from(table)).toHaveLength(0);
  });

  it("shows each workspace only its own rows", async () => {
    await inWs(A, async (s) => {
      for (const table of AI_TABLES) {
        const rows = (await s.tx.select().from(table)) as { workspaceId: string }[];
        expect(rows.every((r) => r.workspaceId === A.workspaceId)).toBe(true);
      }
      expect(await getWorkflowRun(s, seededB.run.id)).toBeNull();
      expect(await getKbDocument(s, seededB.doc.id)).toBeNull();
      expect(await listKbChunks(s, seededB.doc.id)).toEqual([]);
      expect(await listLlmUsageForRun(s, seededB.run.id)).toEqual([]);
      expect(await getCheckpoint(s, { threadId: seededB.run.id, checkpointNs: "" })).toBeNull();
      expect(
        await listWrites(s, { threadId: seededB.run.id, checkpointNs: "", checkpointId: "0001" }),
      ).toEqual([]);
      expect((await getAiLimits(s))?.workspaceId).toBe(A.workspaceId);
    });
  });

  it("rejects writing a row for another workspace", async () => {
    const msg = await pgError(
      inWs(A, (s) => s.tx.insert(llmUsage).values({ workspaceId: B.workspaceId, ...usage() })),
    );
    expect(msg).toMatch(/row-level security/i);
  });

  it("can't attach a checkpoint to another workspace's run (composite FK)", async () => {
    const msg = await pgError(
      inWs(A, (s) =>
        putCheckpoint(s, {
          threadId: seededB.run.id,
          checkpointNs: "",
          checkpointId: "x",
          parentCheckpointId: null,
          checkpointType: "json",
          checkpoint: Buffer.from("{}"),
          metadataType: "json",
          metadata: Buffer.from("{}"),
        }),
      ),
    );
    expect(msg).toMatch(/foreign key/i);
  });

  it("can't update or delete another workspace's runs or documents", async () => {
    await inWs(A, async (s) => {
      expect(await updateWorkflowRunStatus(s, seededB.run.id, "cancelled")).toBeNull();
      expect(await deleteWorkflowRun(s, seededB.run.id)).toBe(false);
      expect(await deleteKbDocument(s, seededB.doc.id)).toBe(false);
    });
    await inWs(B, async (s) => {
      expect((await getWorkflowRun(s, seededB.run.id))?.status).toBe("queued");
      expect(await getKbDocument(s, seededB.doc.id)).not.toBeNull();
    });
  });

  it("keeps the usage ledger append-only for the app role (Req 3.4)", async () => {
    expect(await pgError(inWs(A, (s) => s.tx.update(llmUsage).set({ costUsd: 0 })))).toMatch(
      /permission denied/i,
    );
    expect(await pgError(inWs(A, (s) => s.tx.delete(llmUsage)))).toMatch(/permission denied/i);
  });
});

describe("workflow runs, limits and ledger", () => {
  it("enforces one run per workspace, type and idempotency key (Req 7.6)", async () => {
    const key = randomUUID();
    await inWs(A, (s) =>
      insertWorkflowRun(s, {
        type: "t",
        idempotencyKey: key,
        inputRef: {},
        budgetUsd: 0.1,
        reservedCostUsd: 0.1,
      }),
    );
    expect(
      await pgError(
        inWs(A, (s) =>
          insertWorkflowRun(s, {
            type: "t",
            idempotencyKey: key,
            inputRef: {},
            budgetUsd: 0.1,
            reservedCostUsd: 0.1,
          }),
        ),
      ),
    ).toMatch(/workflow_runs_idempotency/);
    // Same key in another workspace is a different run.
    await inWs(B, (s) =>
      insertWorkflowRun(s, {
        type: "t",
        idempotencyKey: key,
        inputRef: {},
        budgetUsd: 0.1,
        reservedCostUsd: 0.1,
      }),
    );
    const found = await inWs(A, (s) => findWorkflowRunByKey(s, "t", key));
    expect(found?.workspaceId).toBe(A.workspaceId);
  });

  it("counts reservations and ledger spend, then releases the reservation on finish (Req 2.3, 2.5)", async () => {
    const ws = await makeWorkspace(`ai-spend${Date.now()}`);
    await inWs(ws, async (s) => {
      const since = new Date(Date.now() - 60_000);
      expect(await spendSince(s, since)).toBe(0);
      const run = await insertWorkflowRun(s, {
        type: "t",
        idempotencyKey: "k",
        inputRef: {},
        budgetUsd: 0.25,
        reservedCostUsd: 0.25,
      });
      expect(await countActiveWorkflowRuns(s)).toBe(1);
      await insertLlmUsage(s, usage({ workflowRunId: run.id, costUsd: 0.0123 }));
      await insertLlmUsage(
        s,
        usage({ workflowRunId: run.id, costUsd: 0.0007, status: "error", errorCode: "AI_TIMEOUT" }),
      );
      expect(await runLedgerCost(s, run.id)).toBeCloseTo(0.013, 6);
      expect(await spendSince(s, since)).toBeCloseTo(0.25 + 0.013, 6);

      const done = await finishWorkflowRun(s, run.id, "succeeded");
      expect(done?.reservedCostUsd).toBe(0);
      expect(done?.actualCostUsd).toBeCloseTo(0.013, 6);
      expect(done?.finishedAt).not.toBeNull();
      expect(await countActiveWorkflowRuns(s)).toBe(0);
      expect(await spendSince(s, since)).toBeCloseTo(0.013, 6);
    });
  });

  it("only changes status from the allowed states", async () => {
    await inWs(A, async (s) => {
      const run = await insertWorkflowRun(s, {
        type: "t2",
        idempotencyKey: randomUUID(),
        inputRef: {},
        budgetUsd: 0,
        reservedCostUsd: 0,
      });
      const running = await updateWorkflowRunStatus(s, run.id, "running", { from: ["queued"] });
      expect(running?.status).toBe("running");
      expect(running?.startedAt).not.toBeNull();
      expect(await updateWorkflowRunStatus(s, run.id, "running", { from: ["queued"] })).toBeNull();
    });
  });

  it("creates limits from defaults when missing and locks the row", async () => {
    const ws = await makeWorkspace(`ai-lim${Date.now()}`);
    const defaults = { dailyCostLimitUsd: 2, monthlyCostLimitUsd: 20, maxConcurrentRuns: 3 };
    const row = await inWs(ws, (s) => lockAiLimits(s, defaults));
    expect(row).toMatchObject(defaults);
    // An existing row isn't overwritten by the defaults.
    await inWs(ws, (s) => setAiLimits(s, { ...defaults, maxConcurrentRuns: 1 }));
    expect((await inWs(ws, (s) => lockAiLimits(s, defaults))).maxConcurrentRuns).toBe(1);
  });

  it("serialises reservations: a second transaction waits on the locked limits row", async () => {
    const ws = await makeWorkspace(`ai-lock${Date.now()}`);
    const defaults = { dailyCostLimitUsd: 1, monthlyCostLimitUsd: 10, maxConcurrentRuns: 1 };
    const order: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((r) => (release = r));
    const first = inWs(ws, async (s) => {
      await lockAiLimits(s, defaults);
      order.push("first locked");
      await held;
      order.push("first done");
    });
    await new Promise((r) => setTimeout(r, 100));
    const second = inWs(ws, async (s) => {
      await lockAiLimits(s, defaults);
      order.push("second locked");
    });
    await new Promise((r) => setTimeout(r, 200));
    release();
    await Promise.all([first, second]);
    expect(order).toEqual(["first locked", "first done", "second locked"]);
  });

  it("deleting a run deletes its checkpoints and writes but keeps its ledger rows", async () => {
    const s0 = await seed(A);
    await inWs(A, async (s) => {
      expect(await deleteWorkflowRun(s, s0.run.id)).toBe(true);
      expect(await getCheckpoint(s, { threadId: s0.run.id, checkpointNs: "" })).toBeNull();
      expect(
        await listWrites(s, { threadId: s0.run.id, checkpointNs: "", checkpointId: "0001" }),
      ).toEqual([]);
      const kept = await s.tx.execute<{ n: number }>(
        sql`SELECT count(*)::int AS n FROM llm_usage WHERE agent_id = 'test.agent'
            AND workflow_run_id IS NULL AND workspace_id = ${A.workspaceId}`,
      );
      expect(kept.rows[0]?.n).toBeGreaterThanOrEqual(1);
    });
  });
});

describe("usage aggregates (Req 3.5, 10.4)", () => {
  it("groups seeded ledger rows by day, tier, agent, model and workflow type, per workspace", async () => {
    const ws = await makeWorkspace(`ai-agg${Date.now()}`);
    const day1 = new Date("2026-11-10T10:00:00Z");
    const day2 = new Date("2026-11-11T23:30:00Z");
    await inWs(ws, async (s) => {
      const run = await insertWorkflowRun(s, {
        type: "prep.plan",
        idempotencyKey: "a",
        inputRef: {},
        budgetUsd: 1,
        reservedCostUsd: 0,
      });
      const row = (over: Partial<LlmUsageInput>, createdAt: Date) =>
        s.tx.insert(llmUsage).values({ workspaceId: ws.workspaceId, ...usage(over), createdAt });
      await row(
        {
          workflowRunId: run.id,
          tier: "balanced",
          agentId: "prep.planner",
          model: "m-bal",
          costUsd: 0.01,
          inputTokens: 1_000,
          cachedInputTokens: 200,
          outputTokens: 100,
        },
        day1,
      );
      await row(
        {
          workflowRunId: run.id,
          tier: "small",
          agentId: "safety.classifier",
          model: "m-small",
          costUsd: 0.001,
          inputTokens: 50,
          outputTokens: 10,
        },
        day1,
      );
      await row(
        {
          tier: "small",
          agentId: "safety.classifier",
          model: "m-small",
          costUsd: 0.002,
          status: "error",
          errorCode: "provider_server",
          inputTokens: 0,
          outputTokens: 0,
        },
        day2,
      );
    });
    const range = {
      since: new Date("2026-11-01T00:00:00Z"),
      until: new Date("2026-12-01T00:00:00Z"),
    };
    const by = (groupBy: UsageGroup) => inWs(ws, (s) => aggregateUsage(s, { groupBy, ...range }));

    expect((await by("day")).map((r) => [r.key, r.calls, r.errors])).toEqual([
      ["2026-11-10", 2, 0],
      ["2026-11-11", 1, 1],
    ]);
    const tiers = await by("tier");
    expect(tiers.map((r) => r.key)).toEqual(["balanced", "small"]);
    expect(tiers[0]).toMatchObject({
      calls: 1,
      inputTokens: 1_000,
      cachedInputTokens: 200,
      outputTokens: 100,
    });
    expect(tiers[0]!.costUsd).toBeCloseTo(0.01, 9);
    expect(tiers[1]!.costUsd).toBeCloseTo(0.003, 9);
    expect((await by("agent")).map((r) => [r.key, r.calls])).toEqual([
      ["prep.planner", 1],
      ["safety.classifier", 2],
    ]);
    expect((await by("model")).map((r) => r.key)).toEqual(["m-bal", "m-small"]);
    expect((await by("workflow_type")).map((r) => [r.key, r.calls])).toEqual([
      ["prep.plan", 2],
      ["(no workflow)", 1],
    ]);
    // A narrower range and another workspace see less.
    expect(await inWs(ws, (s) => aggregateUsage(s, { groupBy: "day", since: day2 }))).toHaveLength(
      1,
    );
    expect(
      await inWs(B, (s) => aggregateUsage(s, { groupBy: "agent", ...range })),
    ).not.toContainEqual(expect.objectContaining({ key: "prep.planner" }));
    const runs = await inWs(ws, (s) => workflowRunSummary(s, range.since));
    expect(runs).toEqual([{ type: "prep.plan", status: "queued", runs: 1, costUsd: 0 }]);
  });
});

describe("graph checkpoints", () => {
  it("returns the latest checkpoint, lists newest first, and handles writes", async () => {
    await inWs(A, async (s) => {
      const run = await insertWorkflowRun(s, {
        type: "cp",
        idempotencyKey: randomUUID(),
        inputRef: {},
        budgetUsd: 0,
        reservedCostUsd: 0,
      });
      for (const id of ["0001", "0003", "0002"]) {
        await putCheckpoint(s, {
          threadId: run.id,
          checkpointNs: "",
          checkpointId: id,
          parentCheckpointId: null,
          checkpointType: "json",
          checkpoint: Buffer.from(id),
          metadataType: "json",
          metadata: Buffer.from("{}"),
        });
      }
      expect((await getCheckpoint(s, { threadId: run.id, checkpointNs: "" }))?.checkpointId).toBe(
        "0003",
      );
      const got = await getCheckpoint(s, {
        threadId: run.id,
        checkpointNs: "",
        checkpointId: "0002",
      });
      expect(got?.checkpoint.toString()).toBe("0002");
      const before = await listCheckpoints(s, { threadId: run.id, before: "0003", limit: 5 });
      expect(before.map((c) => c.checkpointId)).toEqual(["0002", "0001"]);

      const w = (value: string) => ({
        threadId: run.id,
        checkpointNs: "",
        checkpointId: "0003",
        taskId: "t",
        idx: 0,
        channel: "c",
        valueType: "json",
        value: Buffer.from(value),
        taskPath: "",
      });
      await putWrites(s, [w("first")], "keep-first");
      await putWrites(s, [w("second")], "keep-first");
      const q = { threadId: run.id, checkpointNs: "", checkpointId: "0003" };
      expect((await listWrites(s, q))[0]?.value.toString()).toBe("first");
      await putWrites(s, [w("third")], "replace");
      expect((await listWrites(s, q))[0]?.value.toString()).toBe("third");

      await deleteGraphThread(s, run.id);
      expect(await listCheckpoints(s, { threadId: run.id })).toEqual([]);
      expect(await listWrites(s, q)).toEqual([]);
    });
  });
});

describe("knowledge base", () => {
  it("finds chunks by full-text search within the workspace only (Req 9.3, 9.4)", async () => {
    const a = await inWs(A, (s) => searchChunksByText(s, "indexing trade-offs", { limit: 10 }));
    expect(a.map((h) => h.documentId)).toContain(seededA.doc.id);
    expect(a.map((h) => h.documentId)).not.toContain(seededB.doc.id);
    expect(a[0]?.score).toBeGreaterThan(0);
    expect(
      await inWs(A, (s) => searchChunksByText(s, "indexing", { limit: 10, kinds: ["guideline"] })),
    ).toEqual([]);
  });

  it("ignores documents that aren't ready", async () => {
    await inWs(A, async (s) => {
      const doc = await insertKbDocument(s, {
        kind: "guideline",
        title: "Draft",
        sourceRef: "upload",
        contentHash: randomUUID(),
      });
      await replaceKbChunks(s, doc.id, [
        {
          ordinal: 0,
          text: "zebra crossing policy",
          sourceLocation: { charStart: 0, charEnd: 21 },
          contentHash: randomUUID(),
        },
      ]);
      expect(await searchChunksByText(s, "zebra", { limit: 5 })).toEqual([]);
    });
  });

  it("deleting a document deletes its chunks (Req 9.5)", async () => {
    await inWs(A, async (s) => {
      const doc = await insertKbDocument(s, {
        kind: "other",
        title: "Temp",
        sourceRef: "upload",
        contentHash: randomUUID(),
      });
      await replaceKbChunks(s, doc.id, [
        {
          ordinal: 0,
          text: "temporary",
          sourceLocation: { charStart: 0, charEnd: 9 },
          contentHash: randomUUID(),
        },
        {
          ordinal: 1,
          text: "text",
          sourceLocation: { charStart: 10, charEnd: 14 },
          contentHash: randomUUID(),
        },
      ]);
      expect(await listKbChunks(s, doc.id)).toHaveLength(2);
      expect(await deleteKbDocument(s, doc.id)).toBe(true);
      expect(await listKbChunks(s, doc.id)).toEqual([]);
    });
  });
});

describe("pgvector (ADR-022)", () => {
  it("is installed when REQUIRE_VECTOR=1", () => {
    if (process.env.REQUIRE_VECTOR === "1")
      expect(vector, "REQUIRE_VECTOR=1 but no pgvector").toBe(true);
    if (!vector) console.warn("[database tests] pgvector not installed: vector tests skipped.");
  });

  it("stores embeddings, searches by cosine distance and stays in the workspace", async (ctx) => {
    if (!vector) ctx.skip();
    await inWs(A, async (s) => {
      const doc = await insertKbDocument(s, {
        kind: "guideline",
        title: "Vectors",
        sourceRef: "upload",
        contentHash: randomUUID(),
      });
      const chunks = await replaceKbChunks(
        s,
        doc.id,
        [0, 1, 2].map((i) => ({
          ordinal: i,
          text: `chunk ${i}`,
          sourceLocation: { charStart: i, charEnd: i + 1 },
          contentHash: `vec-${doc.id}-${i}`,
        })),
      );
      expect(
        await setChunkEmbeddings(
          s,
          "emb-test",
          chunks.map((c) => ({ chunkId: c.id, embedding: unitVector(c.ordinal) })),
        ),
      ).toBe(3);
      await setKbDocumentStatus(s, doc.id, "ready");
      expect(await countEmbeddedChunks(s, doc.id)).toBe(3);
      const hits = await searchChunksByVector(s, unitVector(1), {
        limit: 3,
        documentIds: [doc.id],
      });
      expect(hits[0]?.text).toBe("chunk 1");
      expect(hits[0]?.score).toBeCloseTo(0, 6);
      expect(hits).toHaveLength(3);
    });
    // B's chunk ID can't be embedded from A.
    const bChunk = (await inWs(B, (s) => listKbChunks(s, seededB.doc.id)))[0]!;
    expect(
      await inWs(A, (s) =>
        setChunkEmbeddings(s, "emb-test", [{ chunkId: bChunk.id, embedding: unitVector(0) }]),
      ),
    ).toBe(0);
  });

  it("caches embeddings per workspace and purges unused entries with the document (Req 9.6)", async (ctx) => {
    if (!vector) ctx.skip();
    const hash = `cache-${randomUUID()}`;
    await inWs(A, async (s) => {
      await putCachedEmbeddings(s, "emb-test", [{ contentHash: hash, embedding: unitVector(5) }]);
      await putCachedEmbeddings(s, "emb-test", [{ contentHash: hash, embedding: unitVector(6) }]); // first wins
      const got = await getCachedEmbeddings(s, "emb-test", [hash, "missing"]);
      expect(got.size).toBe(1);
      expect(got.get(hash)?.[5]).toBe(1);
      expect((await getCachedEmbeddings(s, "other-model", [hash])).size).toBe(0);
    });
    expect((await inWs(B, (s) => getCachedEmbeddings(s, "emb-test", [hash]))).size).toBe(0);

    await inWs(A, async (s) => {
      const doc = await insertKbDocument(s, {
        kind: "other",
        title: "Cached",
        sourceRef: "upload",
        contentHash: randomUUID(),
      });
      await replaceKbChunks(s, doc.id, [
        {
          ordinal: 0,
          text: "cached",
          sourceLocation: { charStart: 0, charEnd: 6 },
          contentHash: hash,
        },
      ]);
      await deleteKbDocument(s, doc.id);
      expect((await getCachedEmbeddings(s, "emb-test", [hash])).size).toBe(0);
    });
  });

  it("reports a clear error instead of a SQL error when pgvector is missing", async (ctx) => {
    if (vector) ctx.skip();
    const err = await inWs(A, (s) => getCachedEmbeddings(s, "emb-test", ["x"])).catch(
      (e: unknown) => e,
    );
    expect((err as Error).name).toBe("VectorUnavailableError");
  });
});
