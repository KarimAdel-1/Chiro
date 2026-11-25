import type {} from "@ii/database/testing/global-setup";
import {
  createDatabase,
  getSession,
  getTermExplanation,
  insertPersona,
  insertWorkflowRun,
  putTermExplanation,
  setSessionCopilotRun,
  startPracticeSession,
  withWorkspace,
  schema,
} from "@ii/database";
import { makeInterviewWorkspace, type InterviewWs } from "@ii/database/testing/interviews";
import { eq, sql } from "drizzle-orm";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { processPracticePurge, processTermCachePurge } from "../src/jobs/live";
import { processSessionSweep } from "../src/jobs/sessions";

/** Spec 06 tasks 10.2 and 15.1: the daily practice and term-cache purges. */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 3 });
const owner = createDatabase(urls.migrationUrl, { max: 1 });
const db = app.db;
const logger = pino({ level: "silent" });
let W: InterviewWs;

const inWs = <T>(fn: Parameters<typeof withWorkspace<T>>[2]) =>
  withWorkspace(db, { workspaceId: W.workspaceId, userId: W.ownerId }, fn);

async function practice(expired: boolean) {
  return inWs(async (s) => {
    const persona = await insertPersona(s, {
      roleId: W.roleId,
      name: "Purge Persona",
      seniority: "mid",
      background: "Fictional.",
      strengths: [],
      gaps: [],
      profile: {},
      scriptedAnswers: [],
      origin: "seed",
    });
    const session = await startPracticeSession(s, {
      userId: W.ownerId,
      roleId: W.roleId,
      rubricVersionId: null,
      personaId: persona.id,
      weakSpots: [],
      retentionDays: 7,
    });
    if (expired) {
      const run = await insertWorkflowRun(s, {
        type: "practice.live",
        idempotencyKey: session.id,
        inputRef: { sessionId: session.id },
        budgetUsd: 0.5,
        reservedCostUsd: 0,
        status: "running",
      });
      await setSessionCopilotRun(s, session.id, run.id);
      await s.tx
        .update(schema.interviewSessions)
        .set({ expiresAt: sql`now() - interval '1 day'` })
        .where(eq(schema.interviewSessions.id, session.id));
      return { session, runId: run.id };
    }
    return { session, runId: null };
  });
}

beforeAll(async () => {
  W = await makeInterviewWorkspace(db, `sweep${Date.now()}`);
});
afterAll(async () => {
  await app.close();
  await owner.close();
});

describe("practice.purge", () => {
  it("deletes only expired practice sessions with their runs, audits a count, and is idempotent", async () => {
    const old = await practice(true);
    const fresh = await practice(false);
    const first = await processPracticePurge({ db, logger });
    expect(first.deleted).toBeGreaterThanOrEqual(1);
    await inWs(async (s) => {
      expect(await getSession(s, old.session.id)).toBeNull();
      expect(await getSession(s, fresh.session.id)).not.toBeNull();
      const runs = await s.tx
        .select()
        .from(schema.workflowRuns)
        .where(eq(schema.workflowRuns.id, old.runId!));
      expect(runs).toHaveLength(0);
      const audit = await s.tx
        .select()
        .from(schema.auditEvents)
        .where(eq(schema.auditEvents.action, "practice.purged"));
      expect(audit.at(-1)?.metadata).toEqual({ sessions: 1 });
    });
    expect((await processPracticePurge({ db, logger })).deleted).toBe(0);
  });
});

describe("session.sweep: live runs a crashed realtime process left open (D37)", () => {
  it("closes the run of an ended session after the grace period, and leaves fresh ones", async () => {
    const make = async (minutesAgo: number) => {
      const { session } = await practice(false);
      return inWs(async (s) => {
        const run = await insertWorkflowRun(s, {
          type: "practice.live",
          idempotencyKey: session.id,
          inputRef: { sessionId: session.id },
          budgetUsd: 0.5,
          reservedCostUsd: 0.5,
          status: "running",
        });
        await setSessionCopilotRun(s, session.id, run.id);
        await s.tx
          .update(schema.interviewSessions)
          .set({
            status: "completed",
            updatedAt: sql`now() - make_interval(mins => ${minutesAgo})`,
          })
          .where(eq(schema.interviewSessions.id, session.id));
        return run.id;
      });
    };
    const old = await make(10);
    const fresh = await make(1);
    await processSessionSweep({ db, logger });
    const runs = await inWs((s) =>
      s.tx.select({ id: schema.workflowRuns.id }).from(schema.workflowRuns),
    );
    const ids = runs.map((r) => r.id);
    expect(ids).not.toContain(old);
    expect(ids).toContain(fresh);
  });
});

describe("term_cache.purge", () => {
  it("deletes expired explanations and keeps fresh ones", async () => {
    await inWs(async (s) => {
      await putTermExplanation(s, W.roleId, "idempotency", "Safe to repeat.", 1, 30);
      await putTermExplanation(s, W.roleId, "old term", "Expired.", 1, 30);
      await s.tx
        .update(schema.termExplanations)
        .set({ expiresAt: sql`now() - interval '1 hour'` })
        .where(eq(schema.termExplanations.termNorm, "old term"));
    });
    const res = await processTermCachePurge({ db, logger });
    expect(res.deleted).toBeGreaterThanOrEqual(1);
    await inWs(async (s) => {
      expect(await getTermExplanation(s, W.roleId, "idempotency")).toBe("Safe to repeat.");
      expect(await getTermExplanation(s, W.roleId, "old term")).toBeNull();
    });
  });
});
