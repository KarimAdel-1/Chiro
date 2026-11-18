import { randomUUID } from "node:crypto";
import { createAiRuntime, PROMPTS_DIR, TIERS, type ModelConfig } from "@ii/ai";
import { FakeLlmProvider } from "@ii/ai/testing";
import type {} from "@ii/database/testing/global-setup";
import {
  createDatabase,
  insertPersona,
  insertSegment,
  setAiLimits,
  startPracticeSession,
  transitionSession,
  withWorkspace,
} from "@ii/database";
import { makeInterviewWorkspace, type InterviewWs } from "@ii/database/testing/interviews";
import type {} from "@ii/storage/testing/global-setup";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { processAssessmentStart, type AiJobDeps } from "../src/jobs/ai";
import { processSessionSweep } from "../src/jobs/sessions";

/** Spec 03 task 5.3: the `assessment.start` job and the sweep that starts missed analyses (D15). */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });
const logger = pino({ level: "silent" });
const MODELS = Object.fromEntries(
  TIERS.map((t) => [t, { model: "m-test", fallback: null }]),
) as ModelConfig;
let ws: InterviewWs;

const job = (data: unknown, retryCount = 0, retryLimit = 3) => ({
  id: randomUUID(),
  data,
  retryCount,
  retryLimit,
});

// A runtime whose enqueue does nothing: started runs stay `queued`.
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

/** A practice session with one exchange; completed unless `open`. */
async function practiceSession(open = false): Promise<string> {
  return withWorkspace(app.db, { workspaceId: ws.workspaceId, userId: ws.ownerId }, async (s) => {
    const persona = await insertPersona(s, {
      roleId: ws.roleId,
      name: "Sam Rivera",
      seniority: "senior",
      background: "Fictional.",
      strengths: [],
      gaps: [],
      profile: {},
      scriptedAnswers: [],
      origin: "seed",
    });
    const started = await startPracticeSession(s, {
      userId: ws.ownerId,
      roleId: ws.roleId,
      rubricVersionId: ws.versionId,
      personaId: persona.id,
      weakSpots: [],
      retentionDays: 7,
    });
    await insertSegment(s, started.id, {
      seq: 1,
      channel: "mic",
      startMs: 0,
      endMs: 1_000,
      speaker: "interviewer",
      text: "What did you build?",
    });
    await insertSegment(s, started.id, {
      seq: 2,
      channel: "synthetic",
      startMs: 2_000,
      endMs: 3_000,
      speaker: "candidate",
      text: "A returns API.",
    });
    if (!open) await transitionSession(s, started.id, "completed", { reason: "ended" });
    return started.id;
  });
}

beforeAll(async () => {
  ws = await makeInterviewWorkspace(app.db, `asst-${randomUUID().slice(0, 8)}`);
  await withWorkspace(app.db, { workspaceId: ws.workspaceId, userId: null }, (s) =>
    setAiLimits(s, { dailyCostLimitUsd: 5, monthlyCostLimitUsd: 50, maxConcurrentRuns: 50 }),
  );
});

afterAll(async () => {
  await app.close();
});

describe("processAssessmentStart", () => {
  it("starts one run for a completed session; a repeat while it's queued starts nothing", async () => {
    const d = deps();
    const sessionId = await practiceSession();
    const data = { workspaceId: ws.workspaceId, sessionId };
    expect(await processAssessmentStart(d, job(data))).toEqual({ outcome: "started" });
    expect(await processAssessmentStart(d, job(data))).toMatchObject({
      outcome: "skipped",
      reason: "run_active",
    });
  });

  it("skips a session that isn't completed, or doesn't exist; rejects a bad payload", async () => {
    const d = deps();
    const open = await practiceSession(true);
    expect(
      await processAssessmentStart(d, job({ workspaceId: ws.workspaceId, sessionId: open })),
    ).toMatchObject({
      reason: "not_completed",
    });
    expect(
      await processAssessmentStart(
        d,
        job({ workspaceId: ws.workspaceId, sessionId: randomUUID() }),
      ),
    ).toMatchObject({ reason: "gone" });
    expect(await processAssessmentStart(d, job({ sessionId: "x" }))).toEqual({
      outcome: "invalid_payload",
    });
  });
});

describe("session sweep (D15)", () => {
  it("enqueues completed sessions with a transcript and no analysis yet, and only with AI on", async () => {
    const waiting = await practiceSession();
    const queued: string[] = [];
    const res = await processSessionSweep({
      db: app.db,
      logger,
      enqueueAssessment: async (_w, id) => {
        queued.push(id);
      },
    });
    expect(queued).toContain(waiting);
    expect(res.analyses).toBeGreaterThanOrEqual(1);
    // A session whose run already exists isn't enqueued again.
    await processAssessmentStart(deps(), job({ workspaceId: ws.workspaceId, sessionId: waiting }));
    const again: string[] = [];
    await processSessionSweep({
      db: app.db,
      logger,
      enqueueAssessment: async (_w, id) => void again.push(id),
    });
    expect(again).not.toContain(waiting);
    // AI off: nothing is enqueued.
    expect((await processSessionSweep({ db: app.db, logger })).analyses).toBe(0);
  });
});
