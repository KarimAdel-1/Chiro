// Fake AI for this file (spec 06 D25): practice needs AI, and tests never call a paid provider.
process.env.AI_FAKE = "1";

import {
  createDatabase,
  getCaptureSettings,
  insertPersona,
  listInterviews,
  listMyPracticeSessions,
  updateCaptureSettings,
  withWorkspace,
} from "@ii/database";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as personasRoute from "@/app/api/v1/workspaces/[workspaceId]/practice/personas/route";
import * as startRoute from "@/app/api/v1/workspaces/[workspaceId]/practice-sessions/route";
import * as sessionRoute from "@/app/api/v1/workspaces/[workspaceId]/practice-sessions/[sessionId]/route";
import * as endRoute from "@/app/api/v1/workspaces/[workspaceId]/practice-sessions/[sessionId]/end/route";
import * as tokenRoute from "@/app/api/v1/workspaces/[workspaceId]/practice-sessions/[sessionId]/stt-token/route";
import { call, makeWorkspace, type WorkspaceFixture } from "./helpers";
import { makeRole } from "./interview-fixtures";

/** Spec 06 task 13.4: practice sessions through the API, in fake-provider mode. */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });
let W: WorkspaceFixture;
let roleId: string;
let otherRoleId: string;
let personaId: string;
let otherPersonaId: string;
const ws = () => ({ workspaceId: W.id });

async function persona(rid: string, name: string) {
  return withWorkspace(app.db, { workspaceId: W.id, userId: W.members.owner.userId }, (s) =>
    insertPersona(s, {
      roleId: rid,
      name,
      seniority: "Senior",
      background: "Fictional.",
      strengths: ["Queues"],
      gaps: ["Load testing"],
      profile: {},
      scriptedAnswers: ["I worked on payments."],
      origin: "seed",
    }),
  );
}

beforeAll(async () => {
  W = await makeWorkspace(app.db, "practice");
  roleId = (await makeRole(W, { title: "Practice role" })).roleId;
  otherRoleId = (await makeRole(W, { title: "Other role" })).roleId;
  personaId = (await persona(roleId, "Sam Rivera")).id;
  otherPersonaId = (await persona(otherRoleId, "Alex Doe")).id;
});
afterAll(async () => {
  await app.close();
});

const start = (as = W.members.recruiter, body: Record<string, unknown> = {}) =>
  call(startRoute.POST, {
    as,
    method: "POST",
    params: ws(),
    body: { roleId, personaId, weakSpots: [{ kind: "cv_contradiction" }], ...body },
  });

describe("practice sessions (Req 30, 33, 34)", () => {
  it("starts for a readable role, reads back as its owner only, and lists the role's personas", async () => {
    const list = await call(personasRoute.GET, {
      as: W.members.recruiter,
      params: ws(),
      path: `/api/v1/test?roleId=${roleId}`,
    });
    expect(list.status).toBe(200);
    expect(list.body.personas.map((p: { name: string }) => p.name)).toEqual(["Sam Rivera"]);

    const res = await start();
    expect(res.status).toBe(201);
    const id = res.body.session.id as string;
    const mine = await call(sessionRoute.GET, {
      as: W.members.recruiter,
      params: { ...ws(), sessionId: id },
    });
    expect(mine.status).toBe(200);
    expect(mine.body.session).toMatchObject({
      persona: { name: "Sam Rivera" },
      status: "in_progress",
      review: "unavailable",
    });
    for (const other of [W.members.owner, W.members.hiring_manager]) {
      for (const [route, method] of [
        [sessionRoute.GET, "GET"],
        [endRoute.POST, "POST"],
        [tokenRoute.POST, "POST"],
      ] as const) {
        const r = await call(route, {
          as: other,
          method,
          params: { ...ws(), sessionId: id },
          body: method === "POST" ? {} : undefined,
        });
        expect(r.status).toBe(404);
      }
    }
  });

  it("refuses a persona of another role and a role an interviewer isn't assigned to", async () => {
    expect((await start(W.members.recruiter, { personaId: otherPersonaId })).status).toBe(404);
    expect((await start(W.members.interviewer)).status).toBe(404);
  });

  it("mints fake browser tokens for the owner, at most 6 a minute", async () => {
    const id = (await start()).body.session.id as string;
    const statuses: number[] = [];
    for (let i = 0; i < 7; i++)
      statuses.push(
        (
          await call(tokenRoute.POST, {
            as: W.members.recruiter,
            method: "POST",
            params: { ...ws(), sessionId: id },
            body: {},
          })
        ).status,
      );
    expect(statuses.slice(0, 6)).toEqual([200, 200, 200, 200, 200, 200]);
    expect(statuses[6]).toBe(429);
  });

  it("ends a session once and refuses a token afterwards", async () => {
    const id = (await start()).body.session.id as string;
    const end = await call(endRoute.POST, {
      as: W.members.recruiter,
      method: "POST",
      params: { ...ws(), sessionId: id },
      body: {},
    });
    expect(end.body.session.status).toBe("completed");
    const again = await call(endRoute.POST, {
      as: W.members.recruiter,
      method: "POST",
      params: { ...ws(), sessionId: id },
      body: {},
    });
    expect(again.status).toBe(200);
    const token = await call(tokenRoute.POST, {
      as: W.members.recruiter,
      method: "POST",
      params: { ...ws(), sessionId: id },
      body: {},
    });
    expect(token.status).toBe(409);
  });

  it("refuses a new session when today's practice spend would pass the daily cap (D18)", async () => {
    await withWorkspace(
      app.db,
      { workspaceId: W.id, userId: W.members.owner.userId },
      async (s) => {
        const cur = await getCaptureSettings(s);
        await updateCaptureSettings(s, {
          noticeText: cur.notice.noticeText,
          readAloudScript: cur.notice.readAloudScript,
          invitationLine: cur.notice.invitationLine,
          consentMode: cur.notice.consentMode,
          recordingEnabled: cur.notice.recordingEnabled,
          recordingRetentionDays: cur.recordingRetentionDays,
          transcriptRetentionDays: cur.transcriptRetentionDays,
          practiceRetentionDays: cur.practiceRetentionDays,
          practiceSessionCapUsd: 0.5,
          practiceDailyCapUsd: 0.4,
          liveMinutesQuotaMonth: cur.liveMinutesQuotaMonth,
          sessionMaxMinutes: cur.sessionMaxMinutes,
        });
      },
    );
    const res = await start();
    expect(res.status).toBe(429);
    expect(res.body.error.code).toBe("PRACTICE_LIMIT_REACHED");
  });

  it("keeps practice out of every interview list (Req 33.1, 33.5)", async () => {
    const rows = await withWorkspace(app.db, { workspaceId: W.id, userId: null }, (s) =>
      listInterviews(s, { kind: "all" }, { limit: 500, includeCancelled: true }),
    );
    expect(rows).toEqual([]);
  });

  it("lists practice sessions for the person who ran them only (Req 33.2)", async () => {
    const ctx = (userId: string) => ({ workspaceId: W.id, userId });
    const recruiter = W.members.recruiter.userId;
    const mine = await withWorkspace(app.db, ctx(recruiter), (s) =>
      listMyPracticeSessions(s, recruiter),
    );
    expect(mine.length).toBeGreaterThan(0);
    expect(mine[0]).toMatchObject({ personaName: "Sam Rivera" });
    const owner = W.members.owner.userId;
    const theirs = await withWorkspace(app.db, ctx(owner), (s) => listMyPracticeSessions(s, owner));
    expect(theirs.map((x) => x.id)).not.toContain(mine[0]!.id);
  });
});
