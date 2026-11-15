import { eq } from "drizzle-orm";
import { DEFAULT_ROUND_TYPES } from "@ii/shared";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase, type Database } from "./client";
import { withWorkspace, type Scope } from "./context";
import {
  cancelInterview,
  getInterview,
  insertInterview,
  isParticipant,
  listInterviews,
  listParticipants,
  removeParticipants,
  setParticipants,
  updateInterview,
  type InterviewViewer,
} from "./repositories/interviews";
import {
  addPlanItems,
  advancePlanRevision,
  carryOverItems,
  countLivePlanItems,
  getAnalysisPlan,
  getCurrentPlan,
  getPlanItem,
  insertPlan,
  listPlanItems,
  planRefsForCandidate,
  reorderPlanItems,
  setPlanItemPinned,
  setPlanStartError,
  softDeletePlanItem,
  updatePlan,
  updatePlanItem,
  upsertAnalysisPlan,
} from "./repositories/plans";
import { getRoundType, listRoundTypes } from "./repositories/round-types";
import { interviewRoundTypes, type Interview } from "./schema";
import {
  inWs as inWsDb,
  makeInterviewWorkspace,
  planItem,
  type InterviewWs,
} from "./testing/interview-fixtures";

/** Spec 05 task 3.4: interview, plan and round-type repositories (Scope only). */

const urls = inject("db");
let app: ReturnType<typeof createDatabase>;
let db: Database;

const inWs = <T>(ws: { workspaceId: string; ownerId: string }, fn: (s: Scope) => Promise<T>) =>
  inWsDb(db, ws, fn);

/** A workflow run's scope: the workspace, no user (`system()` in the worker). */
const asWorkflow = <T>(ws: InterviewWs, fn: (s: Scope) => Promise<T>) =>
  withWorkspace(db, { workspaceId: ws.workspaceId, userId: null }, fn);

const ALL: InterviewViewer = { kind: "all" };

async function schedule(
  ws: InterviewWs,
  opts: { interviewerIds?: string[]; at: string; applicationId?: string; round?: string },
): Promise<Interview> {
  return inWs(ws, (s) =>
    insertInterview(s, {
      applicationId: opts.applicationId ?? ws.applicationId,
      rubricVersionId: ws.versionId,
      roundType: opts.round ?? "technical",
      scheduledAt: new Date(opts.at),
      plannedDurationMin: 45,
      note: "Bring the system design brief",
      createdBy: ws.ownerId,
      interviewerIds: opts.interviewerIds ?? [ws.interviewerId],
    }),
  );
}

let A: InterviewWs;
let B: InterviewWs;
let first: Interview; // A, interviewer 1, role 1
let second: Interview; // A, interviewers 1 and 2, other role
let orphan: Interview; // A, no interviewer left
let bInterview: Interview;

beforeAll(async () => {
  app = createDatabase(urls.appUrl, { max: 3 });
  db = app.db;
  A = await makeInterviewWorkspace(db, `ra${Date.now()}`);
  B = await makeInterviewWorkspace(db, `rb${Date.now()}`);
  first = await schedule(A, { at: "2026-11-20T09:00:00Z" });
  second = await schedule(A, {
    at: "2026-11-21T09:00:00Z",
    applicationId: A.otherApplicationId,
    interviewerIds: [A.interviewerId, A.interviewer2Id],
  });
  orphan = await schedule(A, { at: "2026-11-22T09:00:00Z", interviewerIds: [A.interviewer2Id] });
  await inWs(A, (s) => removeParticipants(s, orphan.id, [A.interviewer2Id]));
  bInterview = await schedule(B, { at: "2026-11-20T09:00:00Z" });
});

afterAll(async () => {
  await app?.close();
});

describe("round types", () => {
  it("lists active round types in order and skips archived ones", async () => {
    await inWs(A, async (s) => {
      expect((await listRoundTypes(s)).map((r) => [r.key, r.defaultDurationMin])).toEqual(
        DEFAULT_ROUND_TYPES.map((r) => [r.key, r.defaultDurationMin]),
      );
      await s.tx
        .update(interviewRoundTypes)
        .set({ archivedAt: new Date() })
        .where(eq(interviewRoundTypes.key, "final"));
      expect((await listRoundTypes(s)).map((r) => r.key)).not.toContain("final");
      expect(await getRoundType(s, "final")).toBeNull();
      expect((await getRoundType(s, "screening"))?.defaultDurationMin).toBe(30);
      await s.tx
        .update(interviewRoundTypes)
        .set({ archivedAt: null })
        .where(eq(interviewRoundTypes.key, "final"));
    });
    // Each workspace has its own rows.
    const aIds = (await inWs(A, (s) => listRoundTypes(s))).map((r) => r.id);
    const bIds = (await inWs(B, (s) => listRoundTypes(s))).map((r) => r.id);
    expect(aIds.some((id) => bIds.includes(id))).toBe(false);
  });
});

describe("interview repository", () => {
  it("stays in its own workspace", async () => {
    await inWs(A, async (s) => {
      expect(await getInterview(s, bInterview.id, ALL)).toBeNull();
      const ids = (await listInterviews(s, ALL, { limit: 100 })).map((r) => r.id);
      expect(ids).not.toContain(bInterview.id);
      expect(ids).toEqual([first.id, second.id, orphan.id]);
    });
  });

  it("shows each viewer kind only its rows", async () => {
    await inWs(A, async (s) => {
      const list = async (viewer: InterviewViewer) =>
        (await listInterviews(s, viewer, { limit: 100 })).map((r) => r.id);
      expect(await list({ kind: "participant", userId: A.interviewerId })).toEqual([
        first.id,
        second.id,
      ]);
      expect(await list({ kind: "participant", userId: A.interviewer2Id })).toEqual([second.id]);
      // A hiring manager (or anyone) assigned nowhere sees nothing as a participant.
      expect(await list({ kind: "participant", userId: A.managerId })).toEqual([]);
      expect(await list({ kind: "roles", roleIds: [A.otherRoleId] })).toEqual([second.id]);
      expect(await list({ kind: "roles", roleIds: [] })).toEqual([]);
      expect(await list(ALL)).toEqual([first.id, second.id, orphan.id]);

      expect(
        await getInterview(s, first.id, { kind: "participant", userId: A.interviewer2Id }),
      ).toBeNull();
      expect(
        (await getInterview(s, first.id, { kind: "participant", userId: A.interviewerId }))?.id,
      ).toBe(first.id);
      expect(
        await getInterview(s, first.id, { kind: "roles", roleIds: [A.otherRoleId] }),
      ).toBeNull();
      expect((await getInterview(s, first.id, { kind: "roles", roleIds: [A.roleId] }))?.id).toBe(
        first.id,
      );
    });
  });

  it("puts an interview without participants in no interviewer's list (Req 2.9)", async () => {
    await inWs(A, async (s) => {
      expect(await listParticipants(s, [orphan.id])).toEqual([]);
      for (const userId of [A.interviewerId, A.interviewer2Id, A.ownerId]) {
        const ids = (await listInterviews(s, { kind: "participant", userId }, { limit: 100 })).map(
          (r) => r.id,
        );
        expect(ids).not.toContain(orphan.id);
      }
      expect((await getInterview(s, orphan.id, ALL))?.status).toBe("scheduled");
    });
  });

  it("filters by role, application, time window and keyset cursor", async () => {
    await inWs(A, async (s) => {
      const byRole = await listInterviews(s, ALL, { roleId: A.roleId, limit: 100 });
      expect(byRole.map((r) => r.id)).toEqual([first.id, orphan.id]);
      expect(byRole[0]).toMatchObject({ candidateId: A.candidateId, jobRoleId: A.roleId });
      const byApp = await listInterviews(s, ALL, {
        applicationIds: [A.otherApplicationId],
        limit: 100,
      });
      expect(byApp.map((r) => r.id)).toEqual([second.id]);
      expect(await listInterviews(s, ALL, { applicationIds: [], limit: 100 })).toEqual([]);
      const window = await listInterviews(s, ALL, {
        from: new Date("2026-11-21T00:00:00Z"),
        to: new Date("2026-11-22T00:00:00Z"),
        limit: 100,
      });
      expect(window.map((r) => r.id)).toEqual([second.id]);
      const page1 = await listInterviews(s, ALL, { limit: 2 });
      const last = page1.at(-1)!;
      const page2 = await listInterviews(s, ALL, {
        limit: 2,
        after: { scheduledAt: last.scheduledAt, id: last.id },
      });
      expect([...page1, ...page2].map((r) => r.id)).toEqual([first.id, second.id, orphan.id]);
    });
  });

  it("reschedules, reassigns and cancels; cancelled rows only on request", async () => {
    const i = await schedule(A, { at: "2026-11-25T09:00:00Z" });
    await inWs(A, async (s) => {
      const moved = await updateInterview(s, i.id, {
        scheduledAt: new Date("2026-11-26T10:00:00Z"),
        plannedDurationMin: 90,
        roundType: "final",
        note: null,
      });
      expect(moved).toMatchObject({ plannedDurationMin: 90, roundType: "final", note: null });
      const diff = await setParticipants(s, i.id, [A.interviewer2Id, A.ownerId]);
      expect(diff.added.sort()).toEqual([A.interviewer2Id, A.ownerId].sort());
      expect(diff.removed).toEqual([A.interviewerId]);
      expect(await isParticipant(s, i.id, A.interviewerId)).toBe(false);
      expect(await isParticipant(s, i.id, A.ownerId)).toBe(true);
      expect((await setParticipants(s, i.id, [A.ownerId, A.interviewer2Id])).added).toEqual([]);
      expect((await cancelInterview(s, i.id))?.status).toBe("cancelled");
      expect((await listInterviews(s, ALL, { limit: 100 })).map((r) => r.id)).not.toContain(i.id);
      expect(
        (await listInterviews(s, ALL, { limit: 100, includeCancelled: true })).map((r) => r.id),
      ).toContain(i.id);
      expect(
        (await listInterviews(s, ALL, { limit: 100, status: "cancelled" })).map((r) => r.id),
      ).toEqual([i.id]);
    });
  });
});

describe("plan repository", () => {
  it("creates a plan at revision 1 with the defaults, and reads it with live items", async () => {
    await inWs(A, async (s) => {
      const plan = await insertPlan(s, { interviewId: first.id, applicationId: A.applicationId });
      expect(plan).toMatchObject({ revision: 1, questionCount: 8, mixTechnicalPct: 50 });
      expect(plan.coverage).toEqual([]);
      const current = await getCurrentPlan(s, first.id);
      expect(current?.plan.id).toBe(plan.id);
      expect(current?.items).toEqual([]);
      expect(await getCurrentPlan(s, bInterview.id)).toBeNull();
    });
  });

  it("adds, edits, pins, reorders and soft-deletes items; AI values stay apart", async () => {
    await inWs(A, async (s) => {
      const { plan } = (await getCurrentPlan(s, first.id))!;
      const [ai, human, tmpl] = await addPlanItems(s, plan.id, [
        planItem(A, "How did you design the cache?", {
          origin: "ai",
          aiQuestion: "How did you design the cache?",
          aiWhy: "CV claims a caching layer",
          why: "CV claims a caching layer",
        }),
        planItem(A, "What would you test first?"),
        planItem(A, "Tell me about TypeScript at work.", {
          origin: "template",
          kind: "behavioural",
        }),
      ]);
      expect([ai!.position, human!.position, tmpl!.position]).toEqual([0, 1, 2]);

      const edited = await updatePlanItem(s, plan.id, ai!.id, {
        question: "How did you size the cache?",
        normalisedText: "how did you size the cache?",
        editedBy: A.interviewerId,
        editedAt: new Date(),
      });
      expect(edited).toMatchObject({
        question: "How did you size the cache?",
        aiQuestion: "How did you design the cache?",
        aiWhy: "CV claims a caching layer",
        editedBy: A.interviewerId,
        origin: "ai",
      });
      expect((await setPlanItemPinned(s, plan.id, human!.id, true))?.pinned).toBe(true);

      expect(await reorderPlanItems(s, plan.id, [tmpl!.id, ai!.id])).toBe(false); // not all live
      expect(await reorderPlanItems(s, plan.id, [tmpl!.id, ai!.id, human!.id])).toBe(true);
      expect((await listPlanItems(s, plan.id)).map((i) => i.id)).toEqual([
        tmpl!.id,
        ai!.id,
        human!.id,
      ]);

      expect(await softDeletePlanItem(s, plan.id, tmpl!.id)).toBe(true);
      expect(await softDeletePlanItem(s, plan.id, tmpl!.id)).toBe(false);
      expect(await updatePlanItem(s, plan.id, tmpl!.id, { pinned: true })).toBeNull();
      expect((await listPlanItems(s, plan.id)).map((i) => i.id)).toEqual([ai!.id, human!.id]);
      expect(await listPlanItems(s, plan.id, { includeDeleted: true })).toHaveLength(3);
      expect(await countLivePlanItems(s, plan.id)).toBe(2);
      expect((await getPlanItem(s, plan.id, tmpl!.id))?.deletedAt).not.toBeNull();
      expect(await reorderPlanItems(s, plan.id, [human!.id, ai!.id])).toBe(true);
      expect((await listPlanItems(s, plan.id)).map((i) => i.id)).toEqual([human!.id, ai!.id]);
    });
  });

  it("refuses invalid JSON before writing (sources, key points, coverage)", async () => {
    await inWs(A, async (s) => {
      const { plan } = (await getCurrentPlan(s, first.id))!;
      await expect(
        addPlanItems(s, plan.id, [planItem(A, "No source?", { sources: [] })]),
      ).rejects.toThrow();
      await expect(
        updatePlan(s, plan.id, {
          // A level the schema doesn't know, and no source.
          coverage: [
            { requirementId: A.requirementId, level: "excellent", note: "", sources: [] } as never,
          ],
        }),
      ).rejects.toThrow();
    });
  });

  it("checks the revision: a stale save gets null, a fresh one advances", async () => {
    await inWs(A, async (s) => {
      const { plan } = (await getCurrentPlan(s, first.id))!;
      const next = await advancePlanRevision(s, plan.id, plan.revision);
      expect(next).toBe(plan.revision + 1);
      expect(await advancePlanRevision(s, plan.id, plan.revision)).toBeNull();
      expect(await advancePlanRevision(s, plan.id)).toBe(plan.revision + 2);
    });
  });

  it("records and clears the start error code", async () => {
    await inWs(A, async (s) => {
      const { plan } = (await getCurrentPlan(s, first.id))!;
      await setPlanStartError(s, plan.id, "ai_budget_exceeded");
      let row = (await getCurrentPlan(s, first.id))!.plan;
      expect(row.startErrorCode).toBe("ai_budget_exceeded");
      expect(row.startErrorAt).toBeInstanceOf(Date);
      await setPlanStartError(s, plan.id, null);
      row = (await getCurrentPlan(s, first.id))!.plan;
      expect([row.startErrorCode, row.startErrorAt]).toEqual([null, null]);
    });
  });

  it("lets a workflow scope with userId = null read and write plans", async () => {
    await asWorkflow(A, async (s) => {
      const current = await getCurrentPlan(s, first.id, { forUpdate: true });
      expect(current?.items.length).toBe(2);
      await updatePlan(s, current!.plan.id, {
        coverage: [
          {
            requirementId: A.requirementId,
            level: "none",
            note: "Insufficient evidence in the CV",
            sources: [{ kind: "requirement", requirementId: A.requirementId }],
          },
        ],
        gaps: [
          {
            requirementId: A.requirementId,
            sources: [{ kind: "requirement", requirementId: A.requirementId }],
          },
        ],
        profileId: A.profileId,
        generatedAt: new Date(),
      });
      await addPlanItems(s, current!.plan.id, [
        planItem(A, "Which TypeScript features help most?", { origin: "ai" }),
      ]);
      expect(await advancePlanRevision(s, current!.plan.id)).toBeGreaterThan(1);
    });
    const after = await inWs(A, (s) => getCurrentPlan(s, first.id));
    expect(after?.plan.coverage[0]?.level).toBe("none");
    expect(after?.plan.profileId).toBe(A.profileId);
    expect(after?.items).toHaveLength(3);
    // The workflow scope still can't see another workspace.
    expect(await asWorkflow(A, (s) => getCurrentPlan(s, bInterview.id))).toBeNull();
  });

  it("upserts one coverage-only analysis per application", async () => {
    const coverage = [
      {
        requirementId: A.requirementId,
        level: "partial" as const,
        note: "Mentions TypeScript once",
        sources: [{ kind: "requirement" as const, requirementId: A.requirementId }],
      },
    ];
    const one = await asWorkflow(A, (s) =>
      upsertAnalysisPlan(s, A.applicationId, {
        coverage,
        profileId: A.profileId,
        generatedAt: new Date(),
      }),
    );
    const two = await asWorkflow(A, (s) =>
      upsertAnalysisPlan(s, A.applicationId, { coverage: [], generatedAt: new Date() }),
    );
    expect(two.id).toBe(one.id);
    expect(two.revision).toBe(one.revision + 1);
    expect(two.interviewId).toBeNull();
    const read = await inWs(A, (s) => getAnalysisPlan(s, A.applicationId));
    expect(read?.coverage).toEqual([]);
    expect(await inWs(B, (s) => getAnalysisPlan(s, A.applicationId))).toBeNull();
  });

  it("returns a candidate's application and plan IDs", async () => {
    const refs = await inWs(A, (s) => planRefsForCandidate(s, A.candidateId));
    expect(refs.applicationIds.sort()).toEqual([A.applicationId, A.otherApplicationId].sort());
    expect(refs.planIds.length).toBeGreaterThanOrEqual(2); // first's plan and the analysis
    expect(await inWs(B, (s) => planRefsForCandidate(s, A.candidateId))).toEqual({
      applicationIds: [],
      planIds: [],
    });
  });
});

describe("carry-over (Req 4.9)", () => {
  it("lists the latest earlier non-cancelled plan's live items, never a cancelled round's", async () => {
    const C = await makeInterviewWorkspace(db, `rc${Date.now()}`);
    const round1 = await schedule(C, { at: "2026-11-01T09:00:00Z", round: "screening" });
    const cancelled = await schedule(C, { at: "2026-11-05T09:00:00Z" });
    const round2 = await schedule(C, { at: "2026-11-10T09:00:00Z", round: "final" });
    const otherApp = await schedule(C, {
      at: "2026-11-03T09:00:00Z",
      applicationId: C.otherApplicationId,
    });
    const ids = await inWs(C, async (s) => {
      const add = async (i: Interview, questions: string[]) => {
        const plan = await insertPlan(s, { interviewId: i.id, applicationId: i.applicationId });
        return addPlanItems(
          s,
          plan.id,
          questions.map((q) => planItem(C, q)),
        );
      };
      const r1 = await add(round1, ["Round one kept", "Round one deleted"]);
      await softDeletePlanItem(s, r1[1]!.planId, r1[1]!.id);
      await add(cancelled, ["From the cancelled round"]);
      await cancelInterview(s, cancelled.id);
      await add(otherApp, ["Other application"]);
      await add(round2, ["Round two"]);
      return { kept: r1[0]!.id };
    });
    const carry = await inWs(C, (s) => carryOverItems(s, C.applicationId, round2.id));
    expect(carry.map((c) => [c.fromInterviewId, c.item.id])).toEqual([[round1.id, ids.kept]]);
    // Nothing comes before the first round, and an unknown interview gives nothing.
    expect(await inWs(C, (s) => carryOverItems(s, C.applicationId, round1.id))).toEqual([]);
    expect(await inWs(A, (s) => carryOverItems(s, C.applicationId, round2.id))).toEqual([]);
  });
});
