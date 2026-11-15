import { randomUUID } from "node:crypto";
import { readdir, readFile } from "node:fs/promises";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { Writable } from "node:stream";
import {
  addPlanItems,
  createDatabase,
  getPlanForInterview,
  getRubricVersion,
  insertMembership,
  listAuditEvents,
  listPlanItems,
  schema,
  upsertUser,
  withWorkspace,
} from "@ii/database";
import { eq, sql } from "drizzle-orm";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as cvAnalysisRoute from "@/app/api/v1/workspaces/[workspaceId]/applications/[applicationId]/cv-analysis/route";
import * as stageRoute from "@/app/api/v1/workspaces/[workspaceId]/applications/[applicationId]/stage/route";
import * as candidateRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/route";
import * as candidatesRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/route";
import * as cancelRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/cancel/route";
import * as cvRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/cv/route";
import * as generateRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/generate/route";
import * as itemRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/items/[itemId]/route";
import * as itemsRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/items/route";
import * as orderRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/order/route";
import * as planRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/route";
import * as templatesRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/templates/route";
import * as interviewRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/route";
import * as interviewsRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/route";
import * as memberRoute from "@/app/api/v1/workspaces/[workspaceId]/members/[membershipId]/route";
import * as stagesRoute from "@/app/api/v1/workspaces/[workspaceId]/pipeline-stages/route";
import * as rolesRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/route";
import { call, makeWorkspace, newUser, type Member, type WorkspaceFixture } from "./helpers";
import {
  CLAIM_FACT_ID,
  CV_TEXT,
  insertFailedPrepRun,
  makeCandidate,
  makeRole,
  scheduleAs,
  type RoleSetup,
} from "./interview-fixtures";

/**
 * Spec 05 tasks 5 and 6 with AI off (no OPENAI_API_KEY in this file): scheduling, visibility per
 * role, cancel and delete, the deletion cascade, the CV route, and the manual plan path (add,
 * edit, pin, reorder, delete, templates) with AI and human values kept apart.
 */

// Capture the web logs (the logger is created on first use) to prove no plan content reaches them.
const logLines: string[] = [];
(globalThis as { __iiLogger?: unknown }).__iiLogger = pino(
  { level: "debug" },
  new Writable({
    write: (c, _e, cb) => {
      logLines.push(String(c));
      if (process.env.TEST_PRINT_LOGS) process.stderr.write(String(c));
      cb();
    },
  }),
);

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });
let W: WorkspaceFixture;
let R: RoleSetup;
let applicationId: string;
let candidateId: string;
let profileId: string;
let interviewer2: Member;
const ws = () => ({ workspaceId: W.id });
const sys = () => ({ workspaceId: W.id, userId: null });

async function addMember(role: "interviewer" | "recruiter", label: string): Promise<Member> {
  const user = newUser(label);
  const userId = await upsertUser(app.db, { ...user, displayName: user.name });
  const membershipId = await withWorkspace(
    app.db,
    sys(),
    async (s) => (await insertMembership(s, { userId, role })).id,
  );
  return { ...user, userId, membershipId, role };
}

beforeAll(async () => {
  W = await makeWorkspace(app.db, "interviews");
  interviewer2 = await addMember("interviewer", "int2");
  R = await makeRole(W, { hiringManagerIds: [W.members.hiring_manager.userId] });
  const c = await makeCandidate(app.db, W, R.roleId);
  candidateId = c.candidateId;
  applicationId = c.applicationId;
  profileId = c.profileId!;
});
afterAll(async () => {
  await app.close();
});

const schedule = (extra = {}, as: Member = W.members.recruiter, ids?: string[]) =>
  scheduleAs(as, W, applicationId, ids ?? [W.members.interviewer.userId], extra);
const get = (as: Member, interviewId: string) =>
  call(interviewRoute.GET, { as, params: { ...ws(), interviewId } });
const list = (as: Member, query = "") =>
  call(interviewsRoute.GET, { as, params: ws(), path: `/api/v1/x${query}` });
const plan = (as: Member, interviewId: string) =>
  call(planRoute.GET, { as, params: { ...ws(), interviewId } });
/** `interview.prep.start` jobs for this workspace (0 when no producer ever created the tables). */
const jobs = async () => {
  const exists = (
    await app.db.execute<{ t: string | null }>(sql`SELECT to_regclass('pgboss.job')::text AS t`)
  ).rows[0]!.t;
  if (!exists) return 0;
  return (
    await app.db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM pgboss.job WHERE name = 'interview.prep.start' AND data->>'workspaceId' = ${W.id}`,
    )
  ).rows[0]!.n;
};
const audit = () =>
  withWorkspace(app.db, sys(), async (s) => (await listAuditEvents(s, { limit: 200 })).events);
const setStatus = (interviewId: string, status: "in_progress" | "completed") =>
  withWorkspace(app.db, sys(), (s) =>
    s.tx.update(schema.interviews).set({ status }).where(eq(schema.interviews.id, interviewId)),
  );

describe("scheduling (Req 2)", () => {
  it("schedules with the latest published rubric, locks it, makes the plan and queues nothing with AI off", async () => {
    const res = await schedule({ note: "Bring the system design notes." });
    expect(res.status).toBe(201);
    const { interview, prepStatus } = res.body;
    expect(interview).toMatchObject({
      applicationId,
      candidateId,
      roleId: R.roleId,
      rubricVersionId: R.versionId,
      roundType: "technical",
      roundLabel: "Technical",
      plannedDurationMin: 60,
      status: "scheduled",
      interviewers: [{ userId: W.members.interviewer.userId }],
    });
    expect(prepStatus.status).toBe("none");
    expect(await jobs()).toBe(0);
    const version = await withWorkspace(app.db, sys(), (s) =>
      getRubricVersion(s, R.roleId, R.versionId),
    );
    expect(version?.lockedAt).not.toBeNull();
    const row = await withWorkspace(app.db, sys(), (s) => getPlanForInterview(s, interview.id));
    expect(row).toMatchObject({ revision: 1, questionCount: 8, mixTechnicalPct: 50 });
    const event = (await audit()).find(
      (e) => e.action === "interview.scheduled" && e.resourceId === interview.id,
    );
    expect(event?.metadata).toMatchObject({ applicationId, versionId: R.versionId });
    expect(JSON.stringify(event)).not.toMatch(/system design|Ada Example/);
  });

  it("uses the planned duration and plan settings given, and never moves the stage", async () => {
    const before = (
      await call(candidateRoute.GET, { as: W.members.owner, params: { ...ws(), candidateId } })
    ).body.candidate.applications[0].stage.id;
    const res = await schedule({
      roundType: "screening",
      plannedDurationMin: 25,
      plan: { questionCount: 5, mixTechnicalPct: 70 },
    });
    expect(res.status).toBe(201);
    expect(res.body.interview.plannedDurationMin).toBe(25);
    const row = await withWorkspace(app.db, sys(), (s) =>
      getPlanForInterview(s, res.body.interview.id),
    );
    expect(row).toMatchObject({ questionCount: 5, mixTechnicalPct: 70 });
    const after = (
      await call(candidateRoute.GET, { as: W.members.owner, params: { ...ws(), candidateId } })
    ).body.candidate.applications[0].stage.id;
    expect(after).toBe(before);
  });

  it("refuses closed applications, roles without a published rubric and bad interviewers", async () => {
    // A closed stage (Req 2.8).
    const closedApp = (await makeCandidate(app.db, W, R.roleId, { cv: false, name: "Closed" }))
      .applicationId;
    const stages = (await call(stagesRoute.GET, { as: W.members.owner, params: ws() })).body
      .stages as { id: string; kind: string }[];
    const moved = await call(stageRoute.POST, {
      as: W.members.owner,
      method: "POST",
      params: { ...ws(), applicationId: closedApp },
      body: { toStageId: stages.find((s) => s.kind === "closed")!.id },
    });
    expect(moved.status).toBe(200);
    const closed = await scheduleAs(W.members.recruiter, W, closedApp, [
      W.members.interviewer.userId,
    ]);
    expect(closed.status).toBe(409);
    expect(closed.body.error.code).toBe("APPLICATION_CLOSED");

    // No published rubric (D8).
    const draftRole = await makeRole(W, { publish: false, title: "Draft role" });
    const draftApp = (await makeCandidate(app.db, W, draftRole.roleId, { cv: false }))
      .applicationId;
    const noRubric = await scheduleAs(W.members.recruiter, W, draftApp, [
      W.members.interviewer.userId,
    ]);
    expect(noRubric.status).toBe(409);
    expect(noRubric.body.error.code).toBe("NO_PUBLISHED_RUBRIC");

    const hm = await schedule({}, W.members.recruiter, [W.members.hiring_manager.userId]);
    expect(hm.status).toBe(400);
    expect(hm.body.error.details.issues[0].path).toBe("interviewerIds");
    expect((await schedule({}, W.members.recruiter, [randomUUID()])).status).toBe(404);
    expect((await schedule({ roundType: "pairing" })).status).toBe(400);
    expect((await schedule({ rubricVersionId: R.versionId })).status).toBe(400);
    expect((await schedule({ plannedDurationMin: 5 })).status).toBe(400);
    expect((await schedule({ note: "x".repeat(1_001) })).status).toBe(400);
    expect((await schedule({}, W.members.interviewer)).status).toBe(403);
    expect((await schedule({}, W.members.hiring_manager)).status).toBe(403);
  });

  it("reschedules and reassigns, and audits IDs and counts only", async () => {
    const id = (await schedule()).body.interview.id as string;
    const at = new Date(Date.now() + 3 * 86_400_000).toISOString();
    const res = await call(interviewRoute.PATCH, {
      as: W.members.recruiter,
      method: "PATCH",
      params: { ...ws(), interviewId: id },
      body: {
        scheduledAt: at,
        plannedDurationMin: 90,
        roundType: "final",
        interviewerIds: [interviewer2.userId, W.members.owner.userId],
        note: "Private note",
      },
    });
    expect(res.status).toBe(200);
    expect(res.body.interview).toMatchObject({
      scheduledAt: at,
      plannedDurationMin: 90,
      roundType: "final",
      note: "Private note",
    });
    expect(res.body.interview.interviewers.map((i: { userId: string }) => i.userId).sort()).toEqual(
      [interviewer2.userId, W.members.owner.userId].sort(),
    );
    const event = (await audit()).find(
      (e) => e.action === "interview.updated" && e.resourceId === id,
    );
    expect(event?.metadata).toMatchObject({ interviewersAdded: 2, interviewersRemoved: 1 });
    expect(JSON.stringify(event)).not.toMatch(/Private note/);
    const bad = await call(interviewRoute.PATCH, {
      as: W.members.recruiter,
      method: "PATCH",
      params: { ...ws(), interviewId: id },
      body: { rubricVersionId: R.versionId },
    });
    expect(bad.status).toBe(400);
  });

  it("cancel is final; started interviews can't be changed, cancelled or deleted", async () => {
    const id = (await schedule()).body.interview.id as string;
    const p = { ...ws(), interviewId: id };
    const cancel = await call(cancelRoute.POST, {
      as: W.members.recruiter,
      method: "POST",
      params: p,
    });
    expect(cancel.status).toBe(200);
    expect(cancel.body.interview.status).toBe("cancelled");
    const again = await call(cancelRoute.POST, {
      as: W.members.recruiter,
      method: "POST",
      params: p,
    });
    expect(again.body.error.code).toBe("INTERVIEW_CANCELLED");
    const patch = await call(interviewRoute.PATCH, {
      as: W.members.recruiter,
      method: "PATCH",
      params: p,
      body: { plannedDurationMin: 30 },
    });
    expect([patch.status, patch.body.error.code]).toEqual([409, "INTERVIEW_CANCELLED"]);
    // The plan stays readable (D10); cancelled interviews leave the default list.
    expect((await plan(W.members.interviewer, id)).body.planVisible).toBe(true);
    const ids = (await list(W.members.owner)).body.items.map((i: { id: string }) => i.id);
    expect(ids).not.toContain(id);
    const cancelled = (await list(W.members.owner, "?status=cancelled")).body.items;
    expect(cancelled.map((i: { id: string }) => i.id)).toContain(id);

    const started = (await schedule()).body.interview.id as string;
    await setStatus(started, "in_progress");
    const sp = { ...ws(), interviewId: started };
    for (const res of [
      await call(cancelRoute.POST, { as: W.members.recruiter, method: "POST", params: sp }),
      await call(interviewRoute.PATCH, {
        as: W.members.recruiter,
        method: "PATCH",
        params: sp,
        body: { plannedDurationMin: 30 },
      }),
      await call(interviewRoute.DELETE, { as: W.members.recruiter, method: "DELETE", params: sp }),
    ]) {
      expect([res.status, res.body.error.code]).toEqual([409, "INTERVIEW_STARTED"]);
    }
  });

  it("deletes a scheduled or cancelled interview with its prep runs and checkpoints", async () => {
    const id = (await schedule()).body.interview.id as string;
    const runId = await insertFailedPrepRun(app.db, W.id, {
      interviewId: id,
      applicationId,
      mode: "generate",
      questionCount: 8,
      mixTechnicalPct: 50,
    });
    const res = await call(interviewRoute.DELETE, {
      as: W.members.recruiter,
      method: "DELETE",
      params: { ...ws(), interviewId: id },
    });
    expect(res.status).toBe(204);
    const left = await withWorkspace(app.db, sys(), async (s) => ({
      runs: (await s.tx.select().from(schema.workflowRuns).where(eq(schema.workflowRuns.id, runId)))
        .length,
      cps: (
        await s.tx
          .select()
          .from(schema.graphCheckpoints)
          .where(eq(schema.graphCheckpoints.threadId, runId))
      ).length,
      plans: (
        await s.tx
          .select()
          .from(schema.interviewPlans)
          .where(eq(schema.interviewPlans.interviewId, id))
      ).length,
    }));
    expect(left).toEqual({ runs: 0, cps: 0, plans: 0 });
    expect((await get(W.members.owner, id)).status).toBe(404);
  });
});

describe("visibility (Req 1.3, 3, D2, D3, D9)", () => {
  let mine: string;
  let other: string;
  let hiddenRoleInterview: string;

  beforeAll(async () => {
    mine = (await schedule()).body.interview.id;
    other = (await schedule({}, W.members.recruiter, [interviewer2.userId])).body.interview.id;
    // A role the hiring manager isn't assigned to.
    const hidden = await makeRole(W, { title: "Hidden role" });
    const hiddenApp = (await makeCandidate(app.db, W, hidden.roleId, { cv: false, name: "Hidden" }))
      .applicationId;
    hiddenRoleInterview = (
      await scheduleAs(W.members.recruiter, W, hiddenApp, [W.members.interviewer.userId])
    ).body.interview.id;
  });

  it("an assigned interviewer sees only their interviews, with the context and the plan", async () => {
    const ids = (await list(W.members.interviewer)).body.items.map((i: { id: string }) => i.id);
    expect(ids).toContain(mine);
    expect(ids).not.toContain(other);
    const res = await get(W.members.interviewer, mine);
    expect(res.status).toBe(200);
    expect(res.body.planVisible).toBe(true);
    expect(res.body.interview.prepStatus).toMatchObject({ status: "none" });
    expect(res.body.context).toMatchObject({
      candidateName: "Ada Example",
      roleTitle: "Backend Engineer",
      requirements: [
        { id: R.mustId, priority: "must" },
        { id: R.niceId, priority: "nice" },
      ],
      competencies: [{ id: R.competencyId, name: "Database design" }],
    });
    expect(res.body.context.competencies[0].anchors.meets).toBe("Explains the trade-offs");
    expect((await plan(W.members.interviewer, mine)).body.planVisible).toBe(true);
  });

  it("an unassigned interviewer gets 404 on the interview and its plan routes", async () => {
    expect((await get(interviewer2, mine)).status).toBe(404);
    expect((await plan(interviewer2, mine)).status).toBe(404);
    const add = await call(itemsRoute.POST, {
      as: interviewer2,
      method: "POST",
      params: { ...ws(), interviewId: mine },
      body: {
        revision: 1,
        question: "What would you index?",
        kind: "technical",
        targetType: "requirement",
        targetId: R.mustId,
      },
    });
    expect(add.status).toBe(404);
    expect(
      (await call(cvRoute.GET, { as: interviewer2, params: { ...ws(), interviewId: mine } }))
        .status,
    ).toBe(404);
  });

  it("a hiring manager sees the schedule on their roles only, never the plan", async () => {
    const ids = (await list(W.members.hiring_manager)).body.items.map((i: { id: string }) => i.id);
    expect(ids).toEqual(expect.arrayContaining([mine, other]));
    expect(ids).not.toContain(hiddenRoleInterview);
    const res = await get(W.members.hiring_manager, mine);
    expect(res.status).toBe(200);
    expect(res.body.planVisible).toBe(false);
    expect(res.body.interview.prepStatus).toBeNull();
    expect((await plan(W.members.hiring_manager, mine)).body).toEqual({ planVisible: false });
    expect(
      (
        await call(cvRoute.GET, {
          as: W.members.hiring_manager,
          params: { ...ws(), interviewId: mine },
        })
      ).status,
    ).toBe(404);
    expect((await get(W.members.hiring_manager, hiddenRoleInterview)).status).toBe(404);
    const analysis = await call(cvAnalysisRoute.GET, {
      as: W.members.hiring_manager,
      params: { ...ws(), applicationId },
    });
    expect(analysis.body).toEqual({ visible: false });
    // A stale participant row gives a hiring manager no plan access either (D2).
    await withWorkspace(app.db, sys(), (s) =>
      s.tx.insert(schema.interviewParticipants).values({
        workspaceId: W.id,
        interviewId: mine,
        userId: W.members.hiring_manager.userId,
      }),
    );
    expect((await plan(W.members.hiring_manager, mine)).body).toEqual({ planVisible: false });
  });

  it("recruiters see every interview; interviewers still can't open candidates or roles", async () => {
    const ids = (await list(W.members.recruiter)).body.items.map((i: { id: string }) => i.id);
    expect(ids).toEqual(expect.arrayContaining([mine, other, hiddenRoleInterview]));
    expect(
      (await call(candidatesRoute.GET, { as: W.members.interviewer, params: ws() })).status,
    ).toBe(403);
    expect((await call(rolesRoute.GET, { as: W.members.interviewer, params: ws() })).status).toBe(
      403,
    );
    expect(
      (
        await call(candidateRoute.GET, {
          as: W.members.interviewer,
          params: { ...ws(), candidateId },
        })
      ).status,
    ).toBe(403);
  });

  it("an interview left without interviewers stays scheduled and is in no interviewer's list (Req 2.9)", async () => {
    const temp = await addMember("interviewer", "temp-int");
    const id = (await schedule({}, W.members.recruiter, [temp.userId])).body.interview.id;
    const removed = await call(memberRoute.DELETE, {
      as: W.members.owner,
      method: "DELETE",
      params: { ...ws(), membershipId: temp.membershipId },
    });
    expect([200, 204]).toContain(removed.status);
    const res = await get(W.members.owner, id);
    expect(res.body.interview).toMatchObject({ status: "scheduled", interviewers: [] });
    for (const m of [W.members.interviewer, interviewer2]) {
      const ids = (await list(m)).body.items.map((i: { id: string }) => i.id);
      expect(ids).not.toContain(id);
    }
  });

  it("pages with a cursor and filters by role", async () => {
    const page = await list(W.members.owner, `?roleId=${R.roleId}`);
    expect(page.status).toBe(200);
    expect(page.body.items.every((i: { roleId: string }) => i.roleId === R.roleId)).toBe(true);
    expect(page.body.nextCursor).toBeNull();
    expect((await list(W.members.owner, "?cursor=not-a-cursor")).status).toBe(400);
  });

  it("filters by application (the drawer's next interview), with names through the interview", async () => {
    const own = await list(W.members.owner, `?applicationId=${applicationId}`);
    expect(own.status).toBe(200);
    expect(own.body.items.length).toBeGreaterThan(0);
    for (const i of own.body.items) {
      expect(i).toMatchObject({ applicationId, candidateName: expect.any(String) });
      expect(i.roleTitle).not.toBe("");
    }
    const unknown = await list(W.members.owner, `?applicationId=${randomUUID()}`);
    expect(unknown.body.items).toEqual([]);
    expect((await list(W.members.owner, "?applicationId=nope")).status).toBe(400);
  });
});

describe("plan editing with AI off (Req 6.6, 7, 8.5, 13.1)", () => {
  let id: string;
  let revision = 1;
  const p = () => ({ ...ws(), interviewId: id });

  beforeAll(async () => {
    id = (await schedule()).body.interview.id;
  });

  const add = (body: Record<string, unknown>, as: Member = W.members.interviewer) =>
    call(itemsRoute.POST, {
      as,
      method: "POST",
      params: p(),
      body: {
        revision,
        question: "How would you model order history?",
        kind: "technical",
        targetType: "requirement",
        targetId: R.mustId,
        ...body,
      },
    });

  it("adds a question by hand, cited to its target and labelled human", async () => {
    const res = await add({
      keyPoints: [
        { text: "Names the entities", sources: [{ kind: "requirement", requirementId: R.mustId }] },
      ],
    });
    expect(res.status).toBe(201);
    expect(res.body.item).toMatchObject({
      origin: "human",
      kind: "technical",
      targetId: R.mustId,
      sources: [{ kind: "requirement", requirementId: R.mustId }],
      pinned: false,
      editedAt: null,
    });
    expect(res.body.revision).toBe(2);
    revision = 2;
  });

  it("refuses a stale revision with the current plan (409)", async () => {
    const res = await add({ revision: 1 });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe("PLAN_STALE");
    expect(res.body.error.details.current.plan.revision).toBe(2);
    expect(res.body.error.details.current.items).toHaveLength(1);
  });

  it("refuses protected-topic text without echoing it or naming a category (422)", async () => {
    for (const body of [
      { question: "How old are you, roughly?" },
      {
        keyPoints: [
          {
            text: "Mentions their religion",
            sources: [{ kind: "requirement", requirementId: R.mustId }],
          },
        ],
        question: "What is your religion?",
      },
    ]) {
      const res = await add(body);
      expect(res.status).toBe(422);
      expect(res.body.error.code).toBe("BLOCKED_CONTENT");
      expect(JSON.stringify(res.body)).not.toMatch(/old are you|religion|category/i);
    }
  });

  it("checks targets and key point sources inside the interview", async () => {
    expect((await add({ targetId: randomUUID() })).status).toBe(404);
    expect((await add({ targetType: "competency", targetId: R.mustId })).status).toBe(404);
    const badKp = await add({
      keyPoints: [
        { text: "Point", sources: [{ kind: "requirement", requirementId: randomUUID() }] },
      ],
    });
    expect(badKp.status).toBe(400);
    expect(badKp.body.error.details.issues[0].path).toBe("keyPoints.0.sources.0");
    expect((await add({ question: Array(31).fill("word").join(" ") })).status).toBe(400);
  });

  it("keeps AI values and human values apart through edits (Req 7.2, 7.7)", async () => {
    const aiItem = await withWorkspace(app.db, sys(), async (s) => {
      const planRow = (await getPlanForInterview(s, id))!;
      const [item] = await addPlanItems(s, planRow.id, [
        {
          origin: "ai",
          kind: "technical",
          aiQuestion: "Which indexes did the order service need?",
          aiWhy: "Probes the CV claim.",
          question: "Which indexes did the order service need?",
          why: "Probes the CV claim.",
          targetType: "requirement",
          targetId: R.mustId,
          sources: [{ kind: "requirement", requirementId: R.mustId }],
          normalisedText: "which indexes did the order service need?",
        },
      ]);
      return item!;
    });
    const edit = (body: Record<string, unknown>) =>
      call(itemRoute.PATCH, {
        as: W.members.interviewer,
        method: "PATCH",
        params: { ...p(), itemId: aiItem.id },
        body: { revision, ...body },
      });
    const pinned = await edit({ pinned: true });
    expect(pinned.status).toBe(200);
    expect(pinned.body.item).toMatchObject({ pinned: true, editedAt: null, origin: "ai" });
    revision = pinned.body.revision;
    const edited = await edit({
      question: "Which indexes did you add, and why?",
      kind: "behavioural",
    });
    expect(edited.status).toBe(200);
    revision = edited.body.revision;
    expect(edited.body.item).toMatchObject({
      question: "Which indexes did you add, and why?",
      kind: "behavioural",
      editedBy: W.members.interviewer.userId,
      origin: "ai",
    });
    expect(edited.body.item.editedAt).not.toBeNull();
    const stored = await withWorkspace(app.db, sys(), async (s) => {
      const planRow = (await getPlanForInterview(s, id))!;
      return (await listPlanItems(s, planRow.id)).find((i) => i.id === aiItem.id)!;
    });
    expect(stored).toMatchObject({
      aiQuestion: "Which indexes did the order service need?",
      aiWhy: "Probes the CV claim.",
      question: "Which indexes did you add, and why?",
      normalisedText: "which indexes did you add, and why?",
    });
    expect((await edit({ why: "Are you married?" })).status).toBe(422);
  });

  it("reorders by the exact live IDs and soft-deletes", async () => {
    const before = (await plan(W.members.interviewer, id)).body.items as { id: string }[];
    const reversed = before.map((i) => i.id).reverse();
    const bad = await call(orderRoute.PUT, {
      as: W.members.interviewer,
      method: "PUT",
      params: p(),
      body: { revision, itemIds: reversed.slice(1) },
    });
    expect(bad.status).toBe(400);
    const ok = await call(orderRoute.PUT, {
      as: W.members.interviewer,
      method: "PUT",
      params: p(),
      body: { revision, itemIds: reversed },
    });
    expect(ok.status).toBe(200);
    revision = ok.body.revision;
    const after = (await plan(W.members.interviewer, id)).body.items as { id: string }[];
    expect(after.map((i) => i.id)).toEqual(reversed);

    const del = await call(itemRoute.DELETE, {
      as: W.members.interviewer,
      method: "DELETE",
      params: { ...p(), itemId: reversed[0]! },
      path: `/api/v1/x?revision=${revision}`,
    });
    expect(del.status).toBe(200);
    revision = del.body.revision;
    const live = (await plan(W.members.interviewer, id)).body.items as { id: string }[];
    expect(live.map((i) => i.id)).toEqual(reversed.slice(1));
    const all = await withWorkspace(app.db, sys(), async (s) =>
      listPlanItems(s, (await getPlanForInterview(s, id))!.id, { includeDeleted: true }),
    );
    expect(all.find((i) => i.id === reversed[0])?.deletedAt).not.toBeNull();
  });

  it("adds template questions with AI off, cites the CV, and never repeats them", async () => {
    const res = await call(templatesRoute.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: p(),
      body: { revision },
    });
    expect(res.status).toBe(201);
    const items = res.body.items as {
      origin: string;
      targetId: string;
      sources: { kind: string; factId?: string }[];
    }[];
    // The must-have template is left out: a live question already has that target and source
    // (the merge rule); the claim template cites the CV fact and targets the closest requirement.
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({
      origin: "template",
      kind: "behavioural",
      targetId: R.mustId,
      sources: [{ kind: "cv", factId: CLAIM_FACT_ID }],
    });
    revision = res.body.revision;
    const again = await call(templatesRoute.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: p(),
      body: { revision },
    });
    expect(again.status).toBe(201);
    expect(again.body).toEqual({ items: [], revision });
    // The plan now records the profile its CV chips cite, so the CV route opens it (Req 15.2).
    const cv = await call(cvRoute.GET, { as: W.members.interviewer, params: p() });
    expect(cv.status).toBe(200);
    expect(cv.body.text).toBe(CV_TEXT);
    expect(cv.body.facts.map((f: { id: string }) => f.id)).toContain(CLAIM_FACT_ID);
    expect(JSON.stringify(cv.body)).not.toMatch(/storage|workspaces\//i);
    expect(
      (await audit()).some((e) => e.action === "interview.cv_viewed" && e.resourceId === id),
    ).toBe(true);
    const planBody = (await plan(W.members.interviewer, id)).body;
    expect(planBody.plan.profileId).toBe(profileId);
    expect(planBody.prepStatus.status).toBe("ready");
  });

  it("the CV route says NO_PROFILE until the plan read a profile", async () => {
    const fresh = (await schedule()).body.interview.id;
    const res = await call(cvRoute.GET, {
      as: W.members.interviewer,
      params: { ...ws(), interviewId: fresh },
    });
    expect([res.status, res.body.error.code]).toEqual([409, "NO_PROFILE"]);
  });

  it("caps the plan at 20 live questions (Req 8.3)", async () => {
    const full = (await schedule()).body.interview.id;
    let rev = 1;
    for (let n = 0; n < 20; n++) {
      const r = await call(itemsRoute.POST, {
        as: W.members.recruiter,
        method: "POST",
        params: { ...ws(), interviewId: full },
        body: {
          revision: rev,
          question: `Question number ${n}?`,
          kind: "technical",
          targetType: "competency",
          targetId: R.competencyId,
        },
      });
      expect(r.status).toBe(201);
      rev = r.body.revision;
    }
    const over = await call(itemsRoute.POST, {
      as: W.members.recruiter,
      method: "POST",
      params: { ...ws(), interviewId: full },
      body: {
        revision: rev,
        question: "One too many?",
        kind: "technical",
        targetType: "requirement",
        targetId: R.mustId,
      },
    });
    expect([over.status, over.body.error.code]).toEqual([409, "PLAN_LIMIT_REACHED"]);
    const tpl = await call(templatesRoute.POST, {
      as: W.members.recruiter,
      method: "POST",
      params: { ...ws(), interviewId: full },
      body: { revision: rev },
    });
    expect([tpl.status, tpl.body.error.code]).toEqual([409, "PLAN_LIMIT_REACHED"]);
  });

  it("hiring managers can't edit; AI routes say AI_NOT_CONFIGURED after the visibility check", async () => {
    expect((await add({}, W.members.hiring_manager)).status).toBe(403);
    const gen = (as: Member, interviewId: string) =>
      call(generateRoute.POST, {
        as,
        method: "POST",
        params: { ...ws(), interviewId },
        body: { mode: "generate" },
      });
    const res = await gen(W.members.interviewer, id);
    expect([res.status, res.body.error.code]).toEqual([503, "AI_NOT_CONFIGURED"]);
    expect((await gen(interviewer2, id)).status).toBe(404);
    expect((await gen(W.members.interviewer, randomUUID())).status).toBe(404);
    const analysis = await call(cvAnalysisRoute.POST, {
      as: W.members.recruiter,
      method: "POST",
      params: { ...ws(), applicationId },
    });
    expect([analysis.status, analysis.body.error.code]).toEqual([503, "AI_NOT_CONFIGURED"]);
    // No run, no job: the AI-off path starts nothing (Req 13.1).
    const runs = await withWorkspace(app.db, sys(), (s) => s.tx.select().from(schema.workflowRuns));
    expect(runs.filter((r) => r.type.startsWith("interview."))).toEqual([]);
    expect(await jobs()).toBe(0);
  });

  it("keeps question text out of audit metadata and the logs (Req 7.4, 12.4, 12.5)", async () => {
    const events = (await audit()).filter(
      (e) => e.action.startsWith("plan.") || e.action.startsWith("interview."),
    );
    expect(events.some((e) => e.action === "plan.edited")).toBe(true);
    const text = JSON.stringify(events);
    expect(text).not.toMatch(
      /order history|indexes|Your CV says|This role needs|Ada Example|PostgreSQL/,
    );
    const logs = logLines.join("");
    expect(logs.length).toBeGreaterThan(0);
    expect(logs).not.toMatch(
      /order history|indexes did|Your CV says|Led the migration|Ada Example/,
    );
  });
});

describe("deletion cascade (Req 12.3)", () => {
  it("deleting a candidate removes their interviews, plans and prep runs with checkpoints", async () => {
    const c = await makeCandidate(app.db, W, R.roleId, { name: "To delete" });
    const iid = (
      await scheduleAs(W.members.recruiter, W, c.applicationId, [W.members.interviewer.userId])
    ).body.interview.id as string;
    const prepRun = await insertFailedPrepRun(app.db, W.id, {
      interviewId: iid,
      applicationId: c.applicationId,
      mode: "generate",
      questionCount: 8,
      mixTechnicalPct: 50,
    });
    const analysisRun = await insertFailedPrepRun(
      app.db,
      W.id,
      { applicationId: c.applicationId },
      "interview.cv_analysis",
    );
    const res = await call(candidateRoute.DELETE, {
      as: W.members.owner,
      method: "DELETE",
      params: { ...ws(), candidateId: c.candidateId },
    });
    expect(res.status).toBe(204);
    const left = await withWorkspace(app.db, sys(), async (s) => {
      const ids = [prepRun, analysisRun];
      const count = async (
        t: typeof schema.workflowRuns | typeof schema.graphCheckpoints | typeof schema.graphWrites,
      ) =>
        (
          await s.tx.execute<{ n: number }>(
            sql`SELECT count(*)::int AS n FROM ${t} WHERE ${
              t === schema.workflowRuns ? sql`id` : sql`thread_id`
            } IN (${sql.join(
              ids.map((x) => sql`${x}::uuid`),
              sql`, `,
            )})`,
          )
        ).rows[0]!.n;
      return {
        runs: await count(schema.workflowRuns),
        checkpoints: await count(schema.graphCheckpoints),
        writes: await count(schema.graphWrites),
        interviews: (
          await s.tx.select().from(schema.interviews).where(eq(schema.interviews.id, iid))
        ).length,
        plans: (
          await s.tx
            .select()
            .from(schema.interviewPlans)
            .where(eq(schema.interviewPlans.applicationId, c.applicationId))
        ).length,
      };
    });
    expect(left).toEqual({ runs: 0, checkpoints: 0, writes: 0, interviews: 0, plans: 0 });
  });
});

describe("AI never moves stages (Req 2.8, 4.10)", () => {
  it("no interview, plan or prep code imports the stage-move service or writes applications", async () => {
    const repo = fileURLToPath(new URL("../../../", import.meta.url));
    const files: { file: string; text: string }[] = [];
    async function walk(dir: string) {
      let entries;
      try {
        entries = await readdir(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const e of entries) {
        if (e.name === "node_modules" || e.name === ".next" || e.name.startsWith(".")) continue;
        const p = join(dir, e.name);
        if (e.isDirectory()) await walk(p);
        else if (/\.(ts|tsx|mts|js|mjs)$/.test(e.name) && !/\.test\.ts$/.test(e.name)) {
          files.push({
            file: relative(repo, p).replaceAll("\\", "/"),
            text: await readFile(p, "utf8"),
          });
        }
      }
    }
    for (const root of ["apps", "packages", "evals"]) await walk(join(repo, root));
    const interviewCode = files.filter((f) =>
      /interview|plan|prep|cv-analysis/i.test(f.file.split("/").slice(-3).join("/")),
    );
    // The scheduling and plan services, routes, repositories, workflows and the worker job.
    expect(interviewCode.map((f) => f.file)).toEqual(
      expect.arrayContaining([
        "apps/web/src/server/services/interviews.ts",
        "apps/web/src/server/services/plans.ts",
        "packages/database/src/repositories/interviews.ts",
        "packages/ai/src/workflows/interview-prep-validate.ts",
      ]),
    );
    const offenders = interviewCode
      .filter(
        (f) =>
          /["'`][^"'`]*\bstage-moves(?:\.[cm]?[jt]sx?)?["'`]/.test(f.text) ||
          /\bmoveApplicationStage\b|\bmoveStage\b/.test(f.text) ||
          /\.update\(\s*(?:schema\.)?applications\b/.test(f.text) ||
          /\bstage_id\s*=/i.test(f.text),
      )
      .map((f) => f.file);
    expect(offenders).toEqual([]);
    const worker = files.find((f) => f.file === "apps/worker/src/jobs/ai.ts")!;
    expect(worker.text).not.toMatch(/stage-moves|moveApplicationStage|moveStage/);
  });
});
