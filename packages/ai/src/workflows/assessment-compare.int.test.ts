import { randomUUID } from "node:crypto";
import {
  acceptAllRatings,
  createDatabase,
  firstActiveStage,
  getAssessmentDetail,
  getCaptureSettings,
  getComparison,
  getCurrentAssessment,
  insertApplication,
  insertCandidate,
  insertConsent,
  insertInterview,
  insertSegment,
  setAiLimits,
  startInterviewSession,
  transitionSession,
  upsertScore,
  withWorkspace,
} from "@ii/database";
import type {} from "@ii/database/testing/global-setup";
import { makeInterviewWorkspace, type InterviewWs } from "@ii/database/testing/interviews";
import { computeScore, SCORE_FORMULA_VERSION } from "@ii/shared";
import { sql } from "drizzle-orm";
import { afterAll, describe, expect, inject, it } from "vitest";
import { PROMPTS_DIR } from "../index";
import { TIERS, type ModelConfig } from "../config/models";
import { createFakeLiveProvider } from "../providers/fake-live";
import { comparisonHash } from "./assessment-core";
import { createAiRuntime } from "./runtime";

/** Spec 03 task 6.4 (Req 8, D14): `assessment.compare` on the fake provider. */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 6 });
const db = app.db;
const MODELS = Object.fromEntries(
  TIERS.map((t) => [t, { model: "m-test", fallback: null }]),
) as ModelConfig;

const ai = () =>
  createAiRuntime({
    db,
    provider: createFakeLiveProvider(),
    models: MODELS,
    prices: { "m-test": { input: 1, cachedInput: 0.1, output: 4 } },
    enqueue: async () => {},
    promptsDir: PROMPTS_DIR,
    cancelPollMs: 50,
  });

/** A finished interview of `applicationId`, analysed, with every rating confirmed. */
async function scored(ws: InterviewWs, applicationId: string, answer: string): Promise<string> {
  const sys = { workspaceId: ws.workspaceId, userId: null };
  const sessionId = await withWorkspace(
    db,
    { workspaceId: ws.workspaceId, userId: ws.interviewerId },
    async (s) => {
      const interview = await insertInterview(s, {
        applicationId,
        rubricVersionId: ws.versionId,
        roundType: "technical",
        scheduledAt: new Date(),
        plannedDurationMin: 60,
        createdBy: ws.ownerId,
        interviewerIds: [ws.interviewerId],
      });
      const { notice } = await getCaptureSettings(s);
      const consent = await insertConsent(s, {
        interviewId: interview.id,
        noticeVersionId: notice.id,
        consentMode: notice.consentMode,
        outcome: "confirmed",
        candidateAgreement: notice.consentMode === "explicit_agreement" ? "agreed" : "not_asked",
        recordedBy: ws.interviewerId,
      });
      const started = await startInterviewSession(s, {
        interviewId: interview.id,
        consentId: consent.id,
        userId: ws.interviewerId,
        captureMode: "video_call",
        appVersion: "0.1.0",
        device: { os: "win32", arch: "x64" },
      });
      if ("error" in started) throw new Error(started.error);
      const id = started.session.id;
      const lines: [string, string][] = [
        ["mic", "How would you design the order service?"],
        ["system", answer],
        ["mic", "What did you change after the last incident?"],
        ["system", "We added alerts on queue depth and wrote a runbook for the on-call team."],
        ["mic", "How do you test it?"],
        ["system", "Contract tests between services and a nightly load test against staging."],
      ];
      for (const [i, [channel, text]] of lines.entries())
        await insertSegment(s, id, {
          seq: i + 1,
          channel: channel as "mic" | "system",
          startMs: i * 5_000,
          endMs: i * 5_000 + 4_000,
          speaker: channel === "mic" ? "interviewer" : "system",
          text,
        });
      await transitionSession(s, id, "syncing", { reason: "ended" });
      await transitionSession(s, id, "completed");
      return id;
    },
  );
  const rt = ai();
  const { run } = await rt.runner.start(
    sys,
    "assessment.analyse",
    { sessionId, applicationId },
    { idempotencyKey: randomUUID() },
  );
  expect(await rt.runner.execute(sys, run.id)).toEqual({ status: "succeeded" });
  await withWorkspace(db, sys, async (s) => {
    const a = (await getCurrentAssessment(s, sessionId))!;
    await acceptAllRatings(s, a.id, ws.ownerId);
    const d = (await getAssessmentDetail(s, a.id))!;
    const res = computeScore({
      ratings: d.ratings.map((r) => ({
        id: r.competencyId ?? r.languageId!,
        level: r.confirmedLevel,
        weight: r.weight,
      })),
      coverageThreshold: 0.6,
    });
    await upsertScore(s, a, "confirmed", {
      score: res.score,
      coverage: res.coverage,
      coverageThreshold: 0.6,
      breakdown: res.breakdown.map((b) => ({ ...b, label: "Design" })),
      knockOutFlags: [],
      formulaVersion: SCORE_FORMULA_VERSION,
      policyVersion: d.assessment.policyVersion,
    });
  });
  return sessionId;
}

afterAll(async () => {
  await app.close();
});

describe("assessment.compare (Req 8, D14)", () => {
  it("summarises differences per competency, stores them under the input hash, names no one", async () => {
    const ws = await makeInterviewWorkspace(db, `cmp-${randomUUID().slice(0, 8)}`);
    const sys = { workspaceId: ws.workspaceId, userId: null };
    const second = await withWorkspace(
      db,
      { workspaceId: ws.workspaceId, userId: ws.ownerId },
      async (s) => {
        await setAiLimits(s, {
          dailyCostLimitUsd: 50,
          monthlyCostLimitUsd: 500,
          maxConcurrentRuns: 50,
        });
        const c = await insertCandidate(s, { fullName: "Second Candidate", createdBy: ws.ownerId });
        const stage = await firstActiveStage(s);
        return insertApplication(s, {
          candidateId: c.id,
          roleId: ws.roleId,
          stageId: stage!.id,
          createdBy: ws.ownerId,
        });
      },
    );
    await scored(
      ws,
      ws.applicationId,
      "I split it into an order API and a payments worker connected by a queue, with retries.",
    );
    await scored(ws, second.id, "One service with a database.");

    const rt = ai();
    const applicationIds = [ws.applicationId, second.id];
    const { run } = await rt.runner.start(
      sys,
      "assessment.compare",
      { roleId: ws.roleId, applicationIds },
      { idempotencyKey: randomUUID() },
    );
    expect(await rt.runner.execute(sys, run.id)).toEqual({ status: "succeeded" });

    const saved = await withWorkspace(db, sys, async (s) => {
      const rows = await s.tx.execute<{ input_hash: string }>(
        // The service looks it up by the same hash.
        sql`SELECT input_hash FROM comparison_summaries`,
      );
      return getComparison(s, rows.rows[0]!.input_hash);
    });
    const out = saved!.output as {
      keys: { key: string; applicationId: string }[];
      competencies: { id: string; label: string; differences: string; missing: string[] }[];
    };
    expect(out.keys).toEqual([
      { key: "A", applicationId: ws.applicationId },
      { key: "B", applicationId: second.id },
    ]);
    expect(out.competencies).toEqual([
      expect.objectContaining({ id: ws.competencyId, label: "Design", missing: [] }),
    ]);
    const text = JSON.stringify(out);
    expect(text).not.toMatch(/Second Candidate|Cand cmp|prefer|recommend|best|hire|winner/i);
    expect(saved!.inputHash).toMatch(/^[0-9a-f]{64}$/);
    expect(comparisonHash([])).not.toBe(saved!.inputHash);
  });

  it("refuses applications without a confirmed score", async () => {
    const ws = await makeInterviewWorkspace(db, `cmp-${randomUUID().slice(0, 8)}`);
    const sys = { workspaceId: ws.workspaceId, userId: null };
    await withWorkspace(db, sys, (s) =>
      setAiLimits(s, { dailyCostLimitUsd: 50, monthlyCostLimitUsd: 500, maxConcurrentRuns: 50 }),
    );
    const rt = ai();
    const { run } = await rt.runner.start(
      sys,
      "assessment.compare",
      { roleId: ws.roleId, applicationIds: [ws.applicationId, ws.otherApplicationId] },
      { idempotencyKey: randomUUID() },
    );
    expect(await rt.runner.execute(sys, run.id)).toEqual({
      status: "failed",
      errorCode: "COMPARE_NOT_CONFIRMED",
    });
  });
});
