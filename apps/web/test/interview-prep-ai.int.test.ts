// AI on for this file: the web app only starts runs (no model calls), so the key is never used.
process.env.OPENAI_API_KEY = "test-key-never-sent";

import { randomUUID } from "node:crypto";
import {
  createDatabase,
  finishWorkflowRun,
  getPlanForInterview,
  getWorkflowRun,
  listAuditEvents,
  setAiLimits,
  setPlanStartError,
  updateWorkflowRunStatus,
  withWorkspace,
} from "@ii/database";
import { ScheduleInterview } from "@ii/validation";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as cvAnalysisRoute from "@/app/api/v1/workspaces/[workspaceId]/applications/[applicationId]/cv-analysis/route";
import * as generateRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/generate/route";
import * as itemsRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/items/route";
import * as planRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/route";
import { enqueue } from "@/server/jobs";
import { scheduleInterview } from "@/server/services/interviews";
import { call, makeWorkspace, type Member, type WorkspaceFixture } from "./helpers";
import {
  makeCandidate,
  makeRole,
  scheduleAs,
  scheduleBody,
  type RoleSetup,
} from "./interview-fixtures";

/**
 * Spec 05 task 7 with AI on: scheduling queues `interview.prep.start` in its transaction; the
 * generate and CV-analysis routes start runs through `@ii/ai/start` (status, busy, refusals,
 * failures that never block the next run). No model is called: the web app only starts runs.
 */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });
let W: WorkspaceFixture;
let R: RoleSetup;
let applicationId: string;
const ws = () => ({ workspaceId: W.id });
const sys = () => ({ workspaceId: W.id, userId: null });
const LIMITS = { dailyCostLimitUsd: 5, monthlyCostLimitUsd: 50, maxConcurrentRuns: 50 };

beforeAll(async () => {
  W = await makeWorkspace(app.db, "prep-ai");
  R = await makeRole(W);
  applicationId = (await makeCandidate(app.db, W, R.roleId)).applicationId;
  await withWorkspace(app.db, sys(), (s) => setAiLimits(s, LIMITS));
});
afterAll(async () => {
  await app.close();
});

const prepJobs = async (interviewId?: string) =>
  (
    await app.db.execute<{ n: number; data: unknown }>(
      sql`SELECT count(*)::int AS n, min(data::text) AS data FROM pgboss.job
          WHERE name = 'interview.prep.start' AND data->>'workspaceId' = ${W.id}
          ${interviewId ? sql`AND data->>'interviewId' = ${interviewId}` : sql``}`,
    )
  ).rows[0]!;
const runJobs = async (runId: string) =>
  (
    await app.db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'ai.workflow.run' AND data->>'runId' = ${runId}`,
    )
  ).rows[0]!.n;
const newInterview = async () =>
  (await scheduleAs(W.members.recruiter, W, applicationId, [W.members.interviewer.userId])).body
    .interview.id as string;
const generate = (
  interviewId: string,
  body: Record<string, unknown> = { mode: "generate" },
  as: Member = W.members.interviewer,
) =>
  call(generateRoute.POST, {
    as,
    method: "POST",
    params: { ...ws(), interviewId },
    body,
    headers: { "x-request-id": randomUUID() },
  });
const status = async (interviewId: string) =>
  (await call(planRoute.GET, { as: W.members.interviewer, params: { ...ws(), interviewId } })).body
    .prepStatus;
const endRun = (runId: string, code: string) =>
  withWorkspace(app.db, sys(), async (s) => {
    await updateWorkflowRunStatus(s, runId, "running");
    await finishWorkflowRun(s, runId, "failed", code);
  });

describe("scheduling with AI on (Req 4.1)", () => {
  it("queues one interview.prep.start job with IDs only, in the scheduling transaction", async () => {
    const res = await scheduleAs(W.members.recruiter, W, applicationId, [
      W.members.interviewer.userId,
    ]);
    expect(res.status).toBe(201);
    expect(res.body.prepStatus.status).toBe("queued");
    const id = res.body.interview.id as string;
    const row = await prepJobs(id);
    expect(row.n).toBe(1);
    expect(JSON.parse(row.data as string)).toEqual({ workspaceId: W.id, interviewId: id });
  });

  it("a rolled-back schedule leaves no job", async () => {
    const before = (await prepJobs()).n;
    await expect(
      withWorkspace(
        app.db,
        { workspaceId: W.id, userId: W.members.recruiter.userId },
        async (s) => {
          await scheduleInterview(
            s,
            "recruiter",
            ScheduleInterview.parse(scheduleBody(applicationId, [W.members.interviewer.userId])),
          );
          throw new Error("roll back");
        },
      ),
    ).rejects.toThrow("roll back");
    expect((await prepJobs()).n).toBe(before);
  });

  it("job payloads must belong to the transaction's workspace and carry IDs only", async () => {
    await withWorkspace(app.db, sys(), async (s) => {
      await expect(
        enqueue(s, "interview.prep.start", {
          workspaceId: randomUUID(),
          interviewId: randomUUID(),
        }),
      ).rejects.toThrow(/workspace/);
      await expect(
        enqueue(s, "interview.prep.start", {
          workspaceId: W.id,
          interviewId: randomUUID(),
          question: "text",
        } as never),
      ).rejects.toThrow();
    });
  });
});

describe("Generate plan, Generate more, Regenerate plan (Req 4.1, 4.7, 8.2, 8.3)", () => {
  it("starts an interview.prep run with its job and IDs-and-settings input (202)", async () => {
    const id = await newInterview();
    const res = await generate(id, { mode: "generate", questionCount: 6, mixTechnicalPct: 40 });
    expect(res.status).toBe(202);
    expect(res.body.prepStatus.status).toBe("queued");
    const run = await withWorkspace(app.db, sys(), (s) => getWorkflowRun(s, res.body.runId));
    expect(run).toMatchObject({
      type: "interview.prep",
      createdBy: W.members.interviewer.userId,
      reservedCostUsd: 0.3,
      inputRef: {
        interviewId: id,
        applicationId,
        mode: "generate",
        questionCount: 6,
        mixTechnicalPct: 40,
      },
    });
    expect(Object.keys(run!.inputRef).sort()).toEqual(
      ["applicationId", "interviewId", "mixTechnicalPct", "mode", "questionCount"].sort(),
    );
    expect(await runJobs(res.body.runId)).toBe(1);
    expect(await status(id)).toMatchObject({ status: "queued" });
    const events = await withWorkspace(app.db, sys(), async (s) =>
      (await listAuditEvents(s, { limit: 100 })).events.filter(
        (e) => e.action === "plan.generation_requested",
      ),
    );
    expect(events.some((e) => e.metadata.workflowRunId === res.body.runId)).toBe(true);
    // The service wrote nothing the run depends on: stored settings are unchanged.
    const plan = await withWorkspace(app.db, sys(), (s) => getPlanForInterview(s, id));
    expect(plan).toMatchObject({ questionCount: 8, mixTechnicalPct: 50, revision: 1 });

    // A second click while it is queued or running: 409 PLAN_BUSY, no new run.
    const busy = await generate(id);
    expect([busy.status, busy.body.error.code]).toEqual([409, "PLAN_BUSY"]);
    await withWorkspace(app.db, sys(), (s) =>
      updateWorkflowRunStatus(s, res.body.runId, "running"),
    );
    expect((await generate(id, { mode: "regenerate" })).body.error.code).toBe("PLAN_BUSY");
    expect(await status(id)).toMatchObject({ status: "running" });
  });

  it("a failed or dead-lettered run shows failed with its code and doesn't block the next run", async () => {
    const id = await newInterview();
    const first = await generate(id);
    await endRun(first.body.runId, "PREP_INVALID_OUTPUT");
    expect(await status(id)).toMatchObject({ status: "failed", errorCode: "PREP_INVALID_OUTPUT" });
    const second = await generate(id);
    expect(second.status).toBe(202);
    expect(second.body.runId).not.toBe(first.body.runId);
    // Dead-lettered (the worker gave up): marked failed with WORKFLOW_TIMEOUT.
    await withWorkspace(app.db, sys(), (s) =>
      finishWorkflowRun(s, second.body.runId, "failed", "WORKFLOW_TIMEOUT", { from: ["queued"] }),
    );
    expect(await status(id)).toMatchObject({ status: "failed", errorCode: "WORKFLOW_TIMEOUT" });
    expect((await generate(id)).status).toBe(202);
  });

  it("a start refused by the worker shows failed with its code; a click then starts a run", async () => {
    const id = await newInterview();
    await withWorkspace(app.db, sys(), async (s) =>
      setPlanStartError(s, (await getPlanForInterview(s, id))!.id, "ai_budget_exceeded"),
    );
    expect(await status(id)).toMatchObject({ status: "failed", errorCode: "ai_budget_exceeded" });
    const res = await generate(id);
    expect(res.status).toBe(202);
    expect(await status(id)).toMatchObject({ status: "queued" });
  });

  it("over the workspace budget: 429 with a clear message, and the manual path still works", async () => {
    const id = await newInterview();
    await withWorkspace(app.db, sys(), (s) =>
      setAiLimits(s, { ...LIMITS, dailyCostLimitUsd: 0.01 }),
    );
    const res = await generate(id);
    expect([res.status, res.body.error.code]).toEqual([429, "AI_BUDGET_EXCEEDED"]);
    expect(res.body.error.message).toMatch(/by hand/);
    await withWorkspace(app.db, sys(), (s) => setAiLimits(s, LIMITS));
    const manual = await call(itemsRoute.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: { ...ws(), interviewId: id },
      body: {
        revision: 1,
        question: "Walk me through a schema you designed.",
        kind: "technical",
        targetType: "requirement",
        targetId: R.mustId,
      },
    });
    expect(manual.status).toBe(201);
  });

  it("Generate more raises the count by the number to add, never above 20 (Req 8.2–8.3)", async () => {
    const id = await newInterview();
    let rev = 1;
    for (let n = 0; n < 18; n++) {
      const r = await call(itemsRoute.POST, {
        as: W.members.interviewer,
        method: "POST",
        params: { ...ws(), interviewId: id },
        body: {
          revision: rev,
          question: `Question ${n}?`,
          kind: "technical",
          targetType: "requirement",
          targetId: R.mustId,
        },
      });
      rev = r.body.revision;
    }
    const over = await generate(id, { mode: "more", add: 3 });
    expect([over.status, over.body.error.code]).toEqual([409, "PLAN_LIMIT_REACHED"]);
    const ok = await generate(id, { mode: "more", add: 2 });
    expect(ok.status).toBe(202);
    const run = await withWorkspace(app.db, sys(), (s) => getWorkflowRun(s, ok.body.runId));
    expect(run?.inputRef).toMatchObject({ mode: "more", questionCount: 20 });
    expect((await generate(id, { mode: "generate", add: 2 })).status).toBe(400);
  });

  it("checks visibility before the AI switch and the permission before both", async () => {
    const id = await newInterview();
    expect((await generate(id, { mode: "generate" }, W.members.hiring_manager)).status).toBe(403);
    expect((await generate(randomUUID())).status).toBe(404);
    // An interview of another workspace, through this workspace's route.
    const other = await makeWorkspace(app.db, "prep-ai-other");
    const otherRole = await makeRole(other);
    const otherApp = (await makeCandidate(app.db, other, otherRole.roleId, { cv: false }))
      .applicationId;
    const otherId = (
      await scheduleAs(other.members.recruiter, other, otherApp, [other.members.interviewer.userId])
    ).body.interview.id as string;
    expect((await generate(otherId)).status).toBe(404);
  });
});

describe("Analyse CV against this role (Req 11.2)", () => {
  it("starts interview.cv_analysis, shows its status, and refuses busy or no profile", async () => {
    const post = (applicationIdArg: string, as: Member = W.members.recruiter) =>
      call(cvAnalysisRoute.POST, {
        as,
        method: "POST",
        params: { ...ws(), applicationId: applicationIdArg },
        headers: { "x-request-id": randomUUID() },
      });
    const res = await post(applicationId);
    expect(res.status).toBe(202);
    const run = await withWorkspace(app.db, sys(), (s) => getWorkflowRun(s, res.body.runId));
    expect(run).toMatchObject({
      type: "interview.cv_analysis",
      inputRef: { applicationId },
      reservedCostUsd: 0.1,
    });
    expect((await post(applicationId)).body.error.code).toBe("PLAN_BUSY");
    const got = await call(cvAnalysisRoute.GET, {
      as: W.members.recruiter,
      params: { ...ws(), applicationId },
    });
    expect(got.body).toMatchObject({
      visible: true,
      coverage: [],
      prepStatus: { status: "queued" },
    });
    // The role's requirements come with it, so the panel can name each one (no score field).
    expect(got.body.requirements.length).toBeGreaterThan(0);
    expect(got.body.requirements[0]).toEqual({
      id: expect.any(String),
      text: expect.any(String),
      priority: expect.stringMatching(/^(must|nice)$/),
    });
    expect(JSON.stringify(got.body)).not.toMatch(/score|percent|rank/i);
    // Assigned interviewers can read it; nobody else can start it.
    const asInterviewer = await call(cvAnalysisRoute.GET, {
      as: W.members.interviewer,
      params: { ...ws(), applicationId },
    });
    expect(asInterviewer.body.visible).toBe(true);
    expect((await post(applicationId, W.members.interviewer)).status).toBe(403);

    const noCv = (await makeCandidate(app.db, W, R.roleId, { cv: false, name: "No CV" }))
      .applicationId;
    const refused = await post(noCv);
    expect([refused.status, refused.body.error.code]).toEqual([409, "NO_PROFILE"]);
    // An interviewer without an interview on that application gets 404.
    const hidden = await call(cvAnalysisRoute.GET, {
      as: W.members.interviewer,
      params: { ...ws(), applicationId: noCv },
    });
    expect(hidden.status).toBe(404);
  });
});
