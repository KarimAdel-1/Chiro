import {
  createDatabase,
  getDocument,
  getProfile,
  listCompetencies,
  listInterviews,
  listParticipants,
  listPlanItems,
  listRequirements,
  getPlanForInterview,
  listSessionsForInterview,
  withWorkspace,
  type Scope,
} from "@ii/database";
import { createStorage, type Storage } from "@ii/storage";
import { CandidateProfileData, type SourceRef } from "@ii/validation";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as cvRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/cv/route";
import * as planRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/plan/route";
import * as interviewsRoute from "@/app/api/v1/workspaces/[workspaceId]/interviews/route";
import { MAYA_CV_FILE, MAYA_QUESTIONS, SEED_INTERVIEWS } from "../scripts/seed-data/interviews";
import { seedInterviews } from "../scripts/seed-data/seed-interviews";
import { seedRolesAndCandidates } from "../scripts/seed-data/seed-pipeline";
import { seedFinishedSession } from "../scripts/seed-data/seed-sessions";
import * as transcriptRoute from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/transcript/route";
import { call, makeWorkspace, type WorkspaceFixture } from "./helpers";

/**
 * Spec 05 task 12.1: the demo seed's interviews and its one seeded plan. Seeding twice adds
 * nothing; the plan is `origin = seed` (never an AI draft) and every source it stores resolves:
 * requirement and competency IDs exist in this role and rubric version, and every CV quote is
 * the exact slice of the seeded CV text at its span.
 */

const urls = inject("db");
const storageConfig = inject("storage");
const app = createDatabase(urls.appUrl, { max: 2 });
const storage: Storage | null = storageConfig ? createStorage(storageConfig) : null;
let W: WorkspaceFixture;
const owner = () => ({ workspaceId: W.id, userId: W.members.owner.userId });

async function seedAll(scope: Scope) {
  const people = {
    ownerId: W.members.owner.userId,
    recruiterId: W.members.recruiter.userId,
    hiringManagerId: W.members.hiring_manager.userId,
    interviewerId: W.members.interviewer.userId,
  };
  const pipeline = await seedRolesAndCandidates(scope, people);
  const interviews = await seedInterviews(scope, people, { storage });
  return { pipeline, interviews };
}

let first: Awaited<ReturnType<typeof seedAll>>;
let second: Awaited<ReturnType<typeof seedAll>>;

beforeAll(async () => {
  W = await makeWorkspace(app.db, "seed");
  first = await withWorkspace(app.db, owner(), seedAll);
  second = await withWorkspace(app.db, owner(), seedAll);
});
afterAll(async () => {
  storage?.destroy();
  await app.close();
});

describe("demo seed: interviews and the seeded plan", () => {
  it("adds the interviews once; a second run adds nothing", async () => {
    expect(first.interviews).toMatchObject({
      interviews: SEED_INTERVIEWS.length,
      cancelled: SEED_INTERVIEWS.filter((s) => s.cancelled).length,
      plans: 1,
      cv: storage ? "stored" : "text_only",
    });
    expect(second.pipeline).toEqual({ roles: 0, candidates: 0 });
    expect(second.interviews).toEqual({ interviews: 0, cancelled: 0, plans: 0, cv: "none" });

    const all = await withWorkspace(app.db, owner(), (s) =>
      listInterviews(s, { kind: "all" }, { includeCancelled: true, limit: 50 }),
    );
    expect(all).toHaveLength(SEED_INTERVIEWS.length);
    expect(all.filter((i) => i.status === "cancelled")).toHaveLength(1);
    const participants = await withWorkspace(app.db, owner(), (s) =>
      listParticipants(
        s,
        all.map((i) => i.id),
      ),
    );
    // The seed owner is assigned to every one; the seeded interviewer to two.
    for (const i of all) {
      expect(participants.some((p) => p.interviewId === i.id && p.userId === owner().userId)).toBe(
        true,
      );
    }
    expect(participants.filter((p) => p.userId === W.members.interviewer.userId)).toHaveLength(2);
  });

  it("stores one plan with origin seed whose every source resolves", async () => {
    await withWorkspace(app.db, owner(), async (s) => {
      const interviews = await listInterviews(
        s,
        { kind: "all" },
        { includeCancelled: true, limit: 50 },
      );
      const plans = await Promise.all(interviews.map((i) => getPlanForInterview(s, i.id)));
      const seeded = plans.filter((p) => p?.generation?.origin === "seed");
      expect(seeded).toHaveLength(1);
      // The other interviews have an empty plan, as after scheduling with AI off.
      expect(plans.filter((p) => p && !p.generation)).toHaveLength(SEED_INTERVIEWS.length - 1);
      const plan = seeded[0]!;
      const interview = interviews.find((i) => i.id === plan.interviewId)!;
      const items = await listPlanItems(s, plan.id);
      expect(items).toHaveLength(MAYA_QUESTIONS.length);
      expect(items.every((i) => i.origin === "seed" && i.aiQuestion === null)).toBe(true);
      expect(items.every((i) => !i.pinned && i.editedAt === null)).toBe(true);
      expect(items.every((i) => i.keyPoints.length >= 3 && i.sources.length >= 1)).toBe(true);

      const requirements = await listRequirements(s, interview.jobRoleId);
      const competencies = await listCompetencies(s, [interview.rubricVersionId]);
      const profile = await getProfile(s, plan.profileId!);
      expect(profile?.origin).toBe("seed");
      const doc = await getDocument(s, profile!.documentId!);
      expect(doc).toMatchObject({ originalName: MAYA_CV_FILE, status: "extracted" });
      const text = doc!.extractedText!;
      const data = CandidateProfileData.parse(profile!.data);
      const factIds = new Set(
        [
          data.headline,
          data.summary,
          ...data.skills,
          ...data.claims,
          ...data.experience.flatMap((e) => [e.company, e.title, ...e.points]),
        ].flatMap((f) => (f ? [f.id] : [])),
      );
      const reqIds = new Set(requirements.map((r) => r.id));
      const compIds = new Set(competencies.map((c) => c.id));

      const all: SourceRef[] = [
        ...plan.coverage.flatMap((c) => c.sources),
        ...plan.claims.flatMap((c) => c.sources),
        ...plan.gaps.flatMap((g) => g.sources),
        ...items.flatMap((i) => [...i.sources, ...i.keyPoints.flatMap((k) => k.sources)]),
      ];
      let cv = 0;
      for (const src of all) {
        if (src.kind === "requirement") expect(reqIds.has(src.requirementId)).toBe(true);
        else if (src.kind === "competency") expect(compIds.has(src.competencyId)).toBe(true);
        else if (src.kind === "cv") {
          cv++;
          expect(factIds.has(src.factId)).toBe(true);
          expect(text.slice(src.charStart, src.charEnd)).toBe(src.quote);
        } else throw new Error(`unexpected source kind ${src.kind}`);
      }
      expect(cv).toBeGreaterThan(5);
      for (const i of items) {
        expect(i.targetType === "requirement" ? reqIds : compIds).toContain(i.targetId);
      }

      // Every requirement has a coverage entry; gaps, claims and a must-have gap exist.
      expect(plan.coverage.map((c) => c.requirementId).sort()).toEqual([...reqIds].sort());
      expect(plan.claims).toHaveLength(3);
      const mustGap = plan.gaps.find(
        (g) => requirements.find((r) => r.id === g.requirementId)?.priority === "must",
      );
      expect(mustGap).toBeDefined();
      expect(plan.generation).toMatchObject({ origin: "seed", agents: [], mixOff: false });

      if (storage) {
        const bytes = await storage.getObject({ workspaceId: W.id }, { key: doc!.storageKey });
        expect(Buffer.from(bytes).subarray(0, 5).toString()).toBe("%PDF-");
      }
    });
  });

  it("shows the seeded plan to its interviewers through the API, never to hiring managers", async () => {
    const list = await call(interviewsRoute.GET, {
      as: W.members.interviewer,
      params: { workspaceId: W.id },
    });
    expect(list.status).toBe(200);
    const mine = list.body.items as { id: string }[];
    expect(mine).toHaveLength(2);
    const plans = await Promise.all(
      mine.map((i) =>
        call(planRoute.GET, {
          as: W.members.interviewer,
          params: { workspaceId: W.id, interviewId: i.id },
        }),
      ),
    );
    const seeded = plans.find((p) => p.body.plan?.generation?.origin === "seed")!;
    expect(seeded.body.items.map((i: { origin: string }) => i.origin)).toEqual(
      MAYA_QUESTIONS.map(() => "seed"),
    );
    const interviewId: string = seeded.body.plan.interviewId;
    const cv = await call(cvRoute.GET, {
      as: W.members.interviewer,
      params: { workspaceId: W.id, interviewId },
    });
    expect(cv.status).toBe(200);
    expect(cv.body.text).toContain("Led the TypeScript migration");

    const hm = await call(planRoute.GET, {
      as: W.members.hiring_manager,
      params: { workspaceId: W.id, interviewId },
    });
    expect(hm.status).toBe(200);
    expect(hm.body).toEqual({ planVisible: false });
  });
});

describe("demo seed: one finished session (spec 06 task 27)", () => {
  it("adds a completed, transcript-only session once, with its plan, readable by the interviewer", async () => {
    const people = {
      interviewerId: W.members.interviewer.userId,
      recruiterId: W.members.recruiter.userId,
    };
    expect(await withWorkspace(app.db, owner(), (s) => seedFinishedSession(s, people))).toBe(1);
    expect(await withWorkspace(app.db, owner(), (s) => seedFinishedSession(s, people))).toBe(0);
    const found = await withWorkspace(app.db, owner(), async (s) => {
      for (const iv of await listInterviews(s, { kind: "all" }, { limit: 50 }))
        for (const sess of await listSessionsForInterview(s, iv.id))
          if (sess.status === "completed")
            return { iv, sess, plan: await getPlanForInterview(s, iv.id) };
      return null;
    });
    expect(found).not.toBeNull();
    expect(found!.sess).toMatchObject({ recordingEnabled: false, questionsAsked: 3 });
    expect(found!.plan).not.toBeNull();
    expect(found!.sess.actualStartedAt.getTime()).toBeLessThan(Date.now() - 20 * 3_600_000);
    const t = await call(transcriptRoute.GET, {
      as: W.members.interviewer,
      params: { workspaceId: W.id, sessionId: found!.sess.id },
    });
    expect(t.status).toBe(200);
    expect(t.body.transcript.segments).toHaveLength(6);
    expect(t.body.transcript.notes.map((n: { kind: string }) => n.kind).sort()).toEqual([
      "flag",
      "note",
    ]);
  });
});
