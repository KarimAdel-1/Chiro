/**
 * Spec 02 task 12.2: manual live check on OpenAI (PAID; run on demand only, never in CI).
 *
 *   TEST_SUPERUSER_DATABASE_URL=postgres://postgres:postgres@localhost:5433/postgres \
 *     pnpm --filter @ii/ai live-check
 *
 * Runs on a throwaway database: the sample workflow (two agents → grounding → approval), the
 * safety classifier on a few questions and one embedding call, all under a $0.10 budget. Prints
 * the ledger (model, tokens, cost) so it can be compared with the provider's usage page.
 * Prints IDs, counts and costs only, never prompts or outputs.
 */
import { randomUUID } from "node:crypto";
import {
  createDatabase,
  hasVectorColumns,
  insertKbDocument,
  insertMembership,
  insertWorkspace,
  listLlmUsageForRun,
  ledgerSince,
  replaceKbChunks,
  setKbDocumentStatus,
  upsertUser,
  withWorkspace,
} from "@ii/database";
import { startTestDatabase } from "@ii/database/testing";
import {
  AgentExecutor,
  AgentRegistry,
  AiGateway,
  BudgetHandle,
  DbUsageLedger,
  ModelRouter,
  OpenAiProvider,
  PROMPTS_DIR,
  PromptRegistry,
  SafetyFilter,
  ToolRegistry,
  WorkflowRunner,
  ingestDocument,
  loadModelConfig,
  loadPromptRegistry,
  usdToMicros,
} from "../src/index";
import {
  SAMPLE_PROMPT,
  sampleAgents,
  sampleWorkflow,
} from "../src/runtime/__fixtures__/sample-graph";

const BUDGET_USD = 0.1;
const apiKey = process.env.OPENAI_API_KEY;
if (!apiKey) throw new Error("OPENAI_API_KEY is not set");
if (!process.env.TEST_SUPERUSER_DATABASE_URL)
  throw new Error("Set TEST_SUPERUSER_DATABASE_URL (docker pg17)");

const config = loadModelConfig(process.env);
const { urls, stop } = await startTestDatabase();
const app = createDatabase(urls.appUrl, { max: 4 });
const db = app.db;
const out = (s: string) => process.stdout.write(`${s}\n`);

try {
  const userId = await upsertUser(db, {
    authProviderId: "live|owner",
    email: "live-owner@check.example.com",
  });
  const ws = { workspaceId: randomUUID(), userId };
  const startedAt = new Date(Date.now() - 1_000);
  const documentId = await withWorkspace(db, ws, async (s) => {
    await insertWorkspace(s, { name: "Live check", slug: `live-${Date.now()}` });
    await insertMembership(s, { userId, role: "owner" });
    const doc = await insertKbDocument(s, {
      kind: "guideline",
      title: "Interview guide (synthetic)",
      sourceRef: "live-check",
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

  const prompts = new PromptRegistry([...loadPromptRegistry(PROMPTS_DIR).all(), SAMPLE_PROMPT]);
  const tools = new ToolRegistry();
  const gateway = new AiGateway({
    provider: new OpenAiProvider({ apiKey }),
    router: new ModelRouter(config),
    ledger: new DbUsageLedger(db),
  });
  const executor = new AgentExecutor({
    gateway,
    agents: new AgentRegistry(sampleAgents, { prompts, tools }),
    prompts,
    tools,
  });
  const runner = new WorkflowRunner({
    db,
    workflows: [sampleWorkflow(executor)],
    enqueue: async () => {},
    defaultLimits: {
      dailyCostLimitUsd: BUDGET_USD,
      monthlyCostLimitUsd: BUDGET_USD,
      maxConcurrentRuns: 1,
    },
  });

  // 1. The sample workflow (fast tier), interrupted for approval, then resumed.
  const { run } = await runner.start(
    ws,
    "sample.review",
    { documentId },
    { idempotencyKey: "live-check" },
  );
  out(`workflow: ${JSON.stringify(await runner.execute(ws, run.id))}`);
  await runner.resume(ws, run.id, { approved: true });
  out(`workflow after approval: ${JSON.stringify(await runner.execute(ws, run.id))}`);
  const final = await withWorkspace(db, ws, (s) => listLlmUsageForRun(s, run.id));
  out(`workflow ledger rows: ${final.length}`);

  // 2. The safety classifier (small tier) on job-related questions the blocklist doesn't decide.
  const leftover = new BudgetHandle(
    { maxCostMicros: usdToMicros(BUDGET_USD / 2) },
    {},
    null,
    "live safety",
  );
  const safety = await new SafetyFilter({ gateway, prompts }).check(
    [
      "How did you find and fix the race condition in the payment worker?",
      "You'd agree that microservices are always better, right?",
      "Which football team do you support?",
      "Walk me through how you measured the impact of your last performance fix.",
    ],
    "question",
    { workspace: ws, workflowRunId: null, budget: leftover, signal: new AbortController().signal },
  );
  out(
    `safety verdicts: ${JSON.stringify(safety.verdicts)} counts: ${JSON.stringify(safety.counts)}`,
  );

  // 3. Embeddings (embedding tier), if pgvector is installed.
  if (await db.transaction((tx) => hasVectorColumns(tx))) {
    const ingested = await ingestDocument(
      { db, gateway },
      ws,
      documentId,
      "# Guide\n\nAsk for a concrete incident the candidate handled end to end.\n\nProbe how they measured the impact of their change.",
      {
        workflowRunId: null,
        agent: { id: "rag.ingest", version: 1 },
        budget: leftover,
        signal: new AbortController().signal,
      },
    );
    out(`ingest: ${JSON.stringify(ingested)}`);
  }

  // Ledger: everything this check spent, per model.
  const rows = await withWorkspace(db, ws, (s) => ledgerSince(s, startedAt));
  const byModel = new Map<
    string,
    { calls: number; errors: number; input: number; cached: number; output: number; cost: number }
  >();
  for (const r of rows) {
    const m = byModel.get(r.model) ?? {
      calls: 0,
      errors: 0,
      input: 0,
      cached: 0,
      output: 0,
      cost: 0,
    };
    m.calls++;
    if (r.status === "error") m.errors++;
    m.input += r.inputTokens;
    m.cached += r.cachedInputTokens;
    m.output += r.outputTokens;
    m.cost += r.costUsd;
    byModel.set(r.model, m);
  }
  out("\nledger by model:");
  for (const [model, m] of byModel) {
    out(
      `  ${model}: ${m.calls} calls (${m.errors} errors), in ${m.input} (cached ${m.cached}), out ${m.output}, $${m.cost.toFixed(6)}`,
    );
  }
  const total = rows.reduce((n, r) => n + r.costUsd, 0);
  out(`total: ${rows.length} ledger rows, $${total.toFixed(6)} (budget $${BUDGET_USD})`);
  out(
    `errors: ${JSON.stringify(rows.filter((r) => r.status === "error").map((r) => ({ agent: r.agentId, model: r.model, code: r.errorCode, attempt: r.attempt })))}`,
  );
} finally {
  await app.close();
  await stop();
}
