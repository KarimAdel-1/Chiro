import { randomUUID } from "node:crypto";
import {
  createAiRuntime,
  PROMPTS_DIR,
  TIERS,
  type ModelConfig,
  type ProviderRequest,
} from "@ii/ai";
import { FakeLlmProvider } from "@ii/ai/testing";
import type {} from "@ii/database/testing/global-setup";
import {
  cancelInterview,
  createDatabase,
  finishWorkflowRun,
  getPlanForInterview,
  insertInterview,
  insertPlan,
  insertWorkflowRun,
  latestWorkflowRunFor,
  listPlanItems,
  setAiLimits,
  updatePlan,
  withWorkspace,
  type WorkflowRun,
} from "@ii/database";
import { inWs, makeInterviewWorkspace, type InterviewWs } from "@ii/database/testing/interviews";
import type {} from "@ii/storage/testing/global-setup";
import { JOBS } from "@ii/validation";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { processInterviewPrepStart, type AiJobDeps } from "../src/jobs/ai";
import { startWorker, type RunningWorker } from "../src/worker";

/**
 * Spec 05 tasks 7.2 and 10: the `interview.prep.start` job, through the running worker and
 * directly. The worker runs the plan graph on scripted fake-provider answers; the job itself
 * must be idempotent and never leave a stuck status.
 */

const urls = inject("db");
const storage = inject("storage") ?? {
  endpoint: "http://127.0.0.1:9",
  region: "us-east-1",
  bucket: "unused",
  accessKeyId: "unused",
  secretAccessKey: "unused",
};
const MODELS = Object.fromEntries(
  TIERS.map((t) => [t, { model: "m-test", fallback: null }]),
) as ModelConfig;
const logger = pino({ level: "silent" });
const app = createDatabase(urls.appUrl, { max: 4 });
let ws: InterviewWs;

const sys = () => ({ workspaceId: ws.workspaceId, userId: null });
const LIMITS = { dailyCostLimitUsd: 5, monthlyCostLimitUsd: 50, maxConcurrentRuns: 50 };

async function newInterview(): Promise<{ interviewId: string; planId: string }> {
  return inWs(app.db, ws, async (s) => {
    const interview = await insertInterview(s, {
      applicationId: ws.applicationId,
      rubricVersionId: ws.versionId,
      roundType: "technical",
      scheduledAt: new Date(Date.now() + 86_400_000),
      plannedDurationMin: 60,
      createdBy: ws.ownerId,
      interviewerIds: [ws.interviewerId],
    });
    const plan = await insertPlan(s, {
      interviewId: interview.id,
      applicationId: ws.applicationId,
    });
    return { interviewId: interview.id, planId: plan.id };
  });
}

const latestRun = (interviewId: string) =>
  withWorkspace(app.db, sys(), (s) =>
    latestWorkflowRunFor(s, "interview.prep", "interviewId", interviewId),
  );
const planOf = (interviewId: string) =>
  withWorkspace(app.db, sys(), (s) => getPlanForInterview(s, interviewId));
const userText = (r: ProviderRequest) => (r.messages[0] as { content: string }).content;
const isOutput = (name: string) => (r: ProviderRequest) => r.output?.name === name;

/** Answers for the prep agents and the safety classifier (fake provider, no network). */
function scriptedProvider(): FakeLlmProvider {
  const p = new FakeLlmProvider();
  p.on(isOutput("safety_verdicts"), (r) => ({
    kind: "json",
    value: {
      verdicts: (userText(r).match(/^\d+\. /gm) ?? []).map((_, i) => ({
        index: i + 1,
        verdict: "allow",
        categories: [],
        reason: "Job-related.",
      })),
    },
  }));
  const source = (kind: string, id: string) => ({ kind, id, quote: null, anchorLevel: null });
  p.on(isOutput("interviews_question_writer"), () => ({
    kind: "json",
    value: {
      questions: [
        {
          question: "Walk me through a TypeScript service you ran in production.",
          why: "Shows hands-on depth.",
          kind: "technical",
          targetType: "requirement",
          targetId: ws.requirementId,
          priority: 1,
          sources: [source("requirement", ws.requirementId)],
        },
        {
          question: "How do you weigh design trade-offs in a new service?",
          why: "Shows design judgement.",
          kind: "behavioural",
          targetType: "competency",
          targetId: ws.competencyId,
          priority: 2,
          sources: [source("competency", ws.competencyId)],
        },
      ],
    },
  }));
  p.on(isOutput("interviews_answer_guide"), (r) => ({
    kind: "json",
    value: {
      guides: [...userText(r).matchAll(/q:(\d+) target (req|comp):([0-9a-f-]{36})/g)].map(
        ([, index, kind, id]) => ({
          questionIndex: Number(index),
          keyPoints: ["Names a trade-off", "Gives an example", "Explains the result"].map(
            (text) => ({
              text,
              sources: [source(kind === "req" ? "requirement" : "competency", id!)],
            }),
          ),
        }),
      ),
    },
  }));
  return p;
}

const job = (data: unknown, retryCount = 0, retryLimit = 3) => ({
  id: randomUUID(),
  data,
  retryCount,
  retryLimit,
});

beforeAll(async () => {
  ws = await makeInterviewWorkspace(app.db, `prep-${randomUUID().slice(0, 8)}`);
  await withWorkspace(app.db, sys(), (s) => setAiLimits(s, LIMITS));
});
afterAll(async () => {
  await app.close();
});

describe("interview.prep.start through the worker (AI on)", () => {
  let worker: RunningWorker;
  beforeAll(async () => {
    worker = await startWorker({
      databaseUrl: urls.appUrl,
      storage,
      healthPort: 0,
      logger,
      ai: {
        provider: scriptedProvider(),
        models: MODELS,
        prices: { "m-test": { input: 1, cachedInput: 0.1, output: 4 } },
        cancelPollMs: 50,
      },
    });
  });
  afterAll(async () => {
    await worker.stop();
  });

  it("starts one system run from the job, and the worker runs the plan graph to a stored plan", async () => {
    const { interviewId } = await newInterview();
    const jobId = await worker.boss.send(JOBS.interviewPrepStart, {
      workspaceId: ws.workspaceId,
      interviewId,
    });
    let run: WorkflowRun | null = null;
    for (let i = 0; i < 120 && run?.status !== "succeeded" && run?.status !== "failed"; i++) {
      await new Promise((r) => setTimeout(r, 250));
      run = await latestRun(interviewId);
    }
    expect(run).toMatchObject({
      type: "interview.prep",
      idempotencyKey: `interview.prep:${interviewId}:scheduled`,
      createdBy: null,
      status: "succeeded",
      errorCode: null,
      reservedCostUsd: 0,
      inputRef: {
        interviewId,
        applicationId: ws.applicationId,
        mode: "generate",
        questionCount: 8,
        mixTechnicalPct: 50,
      },
    });
    const done = await worker.boss.getJobById(JOBS.interviewPrepStart, jobId!);
    expect(done?.state).toBe("completed");
    // Batch handlers return one result per job; pg-boss stores the array.
    expect(done?.output).toEqual({ value: [{ outcome: "started", runId: run!.id }] });
    // The fixture's profile has no CV text: no coverage, questions from the role only.
    const plan = await planOf(interviewId);
    expect(plan).toMatchObject({ profileId: null, coverage: [], startErrorCode: null });
    expect(plan?.generation).toMatchObject({ origin: "ai", workflowRunId: run!.id });
    const items = await withWorkspace(app.db, sys(), (s) => listPlanItems(s, plan!.id));
    expect(items.map((i) => [i.origin, i.question])).toEqual([
      ["ai", "Walk me through a TypeScript service you ran in production."],
      ["ai", "How do you weigh design trade-offs in a new service?"],
    ]);
  });
});

describe("processInterviewPrepStart (idempotency, skips, refusals)", () => {
  // A runtime whose enqueue does nothing: started runs stay `queued`, which is what "busy" needs.
  const deps = (): AiJobDeps => ({
    db: app.db,
    logger,
    ai: createAiRuntime({
      db: app.db,
      provider: new FakeLlmProvider(),
      models: MODELS,
      promptsDir: PROMPTS_DIR,
      enqueue: async () => {},
    }),
  });

  it("returns the same run for a repeated job (idempotent)", async () => {
    const d = deps();
    const { interviewId } = await newInterview();
    const first = await processInterviewPrepStart(
      d,
      job({ workspaceId: ws.workspaceId, interviewId }),
    );
    expect(first.outcome).toBe("started");
    // The run is queued (no job here), so a repeat sees it active and starts nothing.
    const again = await processInterviewPrepStart(
      d,
      job({ workspaceId: ws.workspaceId, interviewId }),
    );
    expect(again).toMatchObject({ outcome: "skipped", reason: "run_active" });
    // After the run ended, the same key returns the same run instead of a new one.
    await withWorkspace(app.db, sys(), (s) =>
      finishWorkflowRun(s, (first as { runId: string }).runId, "failed", "WORKFLOW_TIMEOUT"),
    );
    const third = await processInterviewPrepStart(
      d,
      job({ workspaceId: ws.workspaceId, interviewId }),
    );
    expect(third).toMatchObject({ outcome: "exists", runId: (first as { runId: string }).runId });
  });

  it("skips gone, cancelled and generated interviews, other workspaces' IDs and bad payloads", async () => {
    const d = deps();
    const cancelled = await newInterview();
    await inWs(app.db, ws, (s) => cancelInterview(s, cancelled.interviewId));
    const generated = await newInterview();
    await inWs(app.db, ws, (s) => updatePlan(s, generated.planId, { generatedAt: new Date() }));
    const other = await makeInterviewWorkspace(app.db, `prep-o-${randomUUID().slice(0, 8)}`);
    const otherInterview = await inWs(app.db, other, async (s) => {
      const i = await insertInterview(s, {
        applicationId: other.applicationId,
        rubricVersionId: other.versionId,
        roundType: "technical",
        scheduledAt: new Date(),
        plannedDurationMin: 30,
        createdBy: other.ownerId,
        interviewerIds: [],
      });
      await insertPlan(s, { interviewId: i.id, applicationId: other.applicationId });
      return i.id;
    });
    const cases: [unknown, string][] = [
      [{ workspaceId: ws.workspaceId, interviewId: randomUUID() }, "gone"],
      [{ workspaceId: ws.workspaceId, interviewId: cancelled.interviewId }, "not_scheduled"],
      [{ workspaceId: ws.workspaceId, interviewId: generated.interviewId }, "generated"],
      // Another workspace's interview under this workspace's scope: RLS hides it.
      [{ workspaceId: ws.workspaceId, interviewId: otherInterview }, "gone"],
    ];
    for (const [data, reason] of cases) {
      expect(await processInterviewPrepStart(d, job(data))).toMatchObject({
        outcome: "skipped",
        reason,
      });
    }
    expect(
      await processInterviewPrepStart(
        d,
        job({ workspaceId: ws.workspaceId, interviewId: cancelled.interviewId, extra: 1 }),
      ),
    ).toEqual({ outcome: "invalid_payload" });
    expect(await latestRun(otherInterview)).toBeNull();
    expect(
      await withWorkspace(app.db, { workspaceId: other.workspaceId, userId: null }, (s) =>
        latestWorkflowRunFor(s, "interview.prep", "interviewId", otherInterview),
      ),
    ).toBeNull();
  });

  it("records a refused start on the plan instead of a stuck status, and clears it on success", async () => {
    const d = deps();
    const { interviewId } = await newInterview();
    const data = { workspaceId: ws.workspaceId, interviewId };

    // Over budget: recorded at once (waiting won't help).
    await withWorkspace(app.db, sys(), (s) =>
      setAiLimits(s, { ...LIMITS, dailyCostLimitUsd: 0.1 }),
    );
    expect(await processInterviewPrepStart(d, job(data))).toEqual({
      outcome: "refused",
      code: "ai_budget_exceeded",
    });
    expect((await planOf(interviewId))?.startErrorCode).toBe("ai_budget_exceeded");
    expect(await latestRun(interviewId)).toBeNull();

    // Busy: retried while attempts remain, recorded on the last one.
    const busyRun = await withWorkspace(app.db, sys(), async (s) => {
      await setAiLimits(s, { ...LIMITS, maxConcurrentRuns: 1 });
      return insertWorkflowRun(s, {
        type: "rubric.draft",
        idempotencyKey: `busy:${randomUUID()}`,
        inputRef: { roleId: ws.roleId },
        budgetUsd: 0.1,
        reservedCostUsd: 0,
      });
    });
    await expect(processInterviewPrepStart(d, job(data, 0, 3))).rejects.toMatchObject({
      code: "CONCURRENCY_LIMIT",
    });
    expect(await processInterviewPrepStart(d, job(data, 3, 3))).toEqual({
      outcome: "refused",
      code: "ai_busy",
    });
    const refused = await planOf(interviewId);
    expect(refused?.startErrorCode).toBe("ai_busy");
    expect(refused?.startErrorAt).not.toBeNull();

    // Room again: the start succeeds and the error is cleared.
    await withWorkspace(app.db, sys(), async (s) => {
      await finishWorkflowRun(s, busyRun.id, "cancelled", "RUN_CANCELLED");
      await setAiLimits(s, LIMITS);
    });
    expect((await processInterviewPrepStart(d, job(data))).outcome).toBe("started");
    const cleared = await planOf(interviewId);
    expect(cleared).toMatchObject({ startErrorCode: null, startErrorAt: null });
  });
});

describe("interview.prep.start with AI off", () => {
  it("is not consumed: the job waits in its queue", async () => {
    const worker = await startWorker({ databaseUrl: urls.appUrl, storage, healthPort: 0, logger });
    try {
      const { interviewId } = await newInterview();
      const jobId = await worker.boss.send(JOBS.interviewPrepStart, {
        workspaceId: ws.workspaceId,
        interviewId,
      });
      await new Promise((r) => setTimeout(r, 2_500));
      const waiting = await worker.boss.getJobById(JOBS.interviewPrepStart, jobId!);
      expect(waiting?.state).toBe("created");
      expect(await latestRun(interviewId)).toBeNull();
      await worker.boss.cancel(JOBS.interviewPrepStart, jobId!);
    } finally {
      await worker.stop();
    }
  });
});
