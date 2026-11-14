import { randomUUID } from "node:crypto";
import {
  createDatabase,
  insertDocument,
  insertProfile,
  insertWorkflowRun,
  listProfileVersions,
  withWorkspace,
  schema,
} from "@ii/database";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as profileRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/profile/route";
import * as candidateRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/route";
import * as candidatesRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/route";
import { call, makeWorkspace, type Member, type WorkspaceFixture } from "./helpers";

/** Spec 04 task 12.2: profile review (Req 8.8) and the deletion of parse runs with a candidate. */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });
let W: WorkspaceFixture;
const ws = () => ({ workspaceId: W.id });

const CV = "Jordan Sample\nSenior Backend Engineer\nSkills: TypeScript, PostgreSQL";
const cvFact = (id: string, text: string) => {
  const start = CV.indexOf(text);
  return {
    id,
    text,
    source: { kind: "cv" as const, charStart: start, charEnd: start + text.length, quote: text },
  };
};

async function candidateWithProfile() {
  const c = (
    await call(candidatesRoute.POST, {
      as: W.members.recruiter,
      method: "POST",
      params: ws(),
      body: { fullName: "Jordan Sample" },
    })
  ).body.candidate;
  const documentId = await withWorkspace(
    app.db,
    { workspaceId: W.id, userId: W.members.recruiter.userId },
    async (s) => {
      const doc = await insertDocument(s, {
        candidateId: c.id,
        storageKey: `ws/${W.id}/candidates/${c.id}/documents/${randomUUID()}`,
        mime: "application/pdf",
        sizeBytes: 10,
        sha256: randomUUID(),
        originalName: "cv.pdf",
        uploadedBy: W.members.recruiter.userId,
      });
      await insertProfile(s, {
        candidateId: c.id,
        documentId: doc.id,
        origin: "ai",
        data: {
          headline: cvFact("f_headline01", "Senior Backend Engineer"),
          skills: [
            cvFact("f_skilltypes", "TypeScript"),
            {
              id: "f_addedbyown",
              text: "Mentoring",
              source: { kind: "added", by: W.members.owner.userId },
            },
          ],
          experience: [],
          education: [],
          claims: [],
        },
        parser: { agent: "candidates.cv_parser" },
      });
      return doc.id;
    },
  );
  return { candidateId: c.id as string, documentId };
}

const put = (as: Member, candidateId: string, body: unknown) =>
  call(profileRoute.PUT, { as, method: "PUT", params: { ...ws(), candidateId }, body });

beforeAll(async () => {
  W = await makeWorkspace(app.db, "review");
});
afterAll(async () => {
  await app.close();
});

describe("profile review", () => {
  it("saves a reviewed version, keeps CV sources and credits new facts to the reviewer", async () => {
    const { candidateId } = await candidateWithProfile();
    const res = await put(W.members.recruiter, candidateId, {
      basedOnVersion: 1,
      profile: {
        headline: {
          ...cvFact("f_headline01", "Senior Backend Engineer"),
          text: "Senior backend engineer",
        },
        skills: [
          cvFact("f_skilltypes", "TypeScript"),
          {
            id: "f_addedbyown",
            text: "Mentoring juniors",
            source: { kind: "added", by: W.members.recruiter.userId },
          },
          // Spoofed author: the server credits the reviewer instead.
          { id: "f_newskill01", text: "Go", source: { kind: "added", by: W.members.owner.userId } },
        ],
        experience: [],
        education: [],
        claims: [],
      },
    });
    expect(res.status).toBe(200);
    const p = res.body.candidate.profile;
    expect(p).toMatchObject({
      version: 2,
      origin: "reviewed",
      reviewed: { by: W.members.recruiter.userId },
    });
    expect(p.data.headline).toMatchObject({
      text: "Senior backend engineer",
      source: { kind: "cv", quote: "Senior Backend Engineer" },
    });
    const skills = Object.fromEntries(
      p.data.skills.map((f: { id: string; source: unknown }) => [f.id, f.source]),
    );
    expect(skills.f_addedbyown).toEqual({ kind: "added", by: W.members.owner.userId }); // original author kept
    expect(skills.f_newskill01).toEqual({ kind: "added", by: W.members.recruiter.userId });
    expect(p.people[W.members.owner.userId]).toBeTruthy();
    expect(p.people[W.members.recruiter.userId]).toBeTruthy();

    const versions = await withWorkspace(app.db, { workspaceId: W.id, userId: null }, (s) =>
      listProfileVersions(s, candidateId),
    );
    expect(versions.map((v) => [v.version, v.origin])).toEqual([
      [2, "reviewed"],
      [1, "ai"],
    ]);
  });

  it("refuses a hand-made CV citation, a stale version and members without candidates.manage", async () => {
    const { candidateId } = await candidateWithProfile();
    const forged = {
      basedOnVersion: 1,
      profile: {
        skills: [
          {
            ...cvFact("f_skilltypes", "TypeScript"),
            source: { kind: "cv", charStart: 0, charEnd: 13, quote: "Jordan Sample" },
          },
        ],
        experience: [],
        education: [],
        claims: [],
      },
    };
    expect((await put(W.members.recruiter, candidateId, forged)).status).toBe(400);
    const invented = {
      basedOnVersion: 1,
      profile: {
        skills: [cvFact("f_inventedcv", "PostgreSQL")],
        experience: [],
        education: [],
        claims: [],
      },
    };
    expect((await put(W.members.recruiter, candidateId, invented)).status).toBe(400);

    const ok = {
      basedOnVersion: 1,
      profile: { skills: [], experience: [], education: [], claims: [] },
    };
    expect((await put(W.members.recruiter, candidateId, ok)).status).toBe(200);
    const stale = await put(W.members.recruiter, candidateId, ok);
    expect(stale.status).toBe(409);
    expect((await put(W.members.interviewer, candidateId, ok)).status).toBe(403);
    expect((await put(W.members.hiring_manager, candidateId, ok)).status).toBe(403);
  });
});

describe("deleting a candidate", () => {
  it("also deletes the workflow runs (and checkpoints) of their documents", async () => {
    const { candidateId, documentId } = await candidateWithProfile();
    const runId = await withWorkspace(
      app.db,
      { workspaceId: W.id, userId: null },
      async (s) =>
        (
          await insertWorkflowRun(s, {
            type: "cv.parse",
            idempotencyKey: `cv.parse:${documentId}`,
            inputRef: { documentId },
            budgetUsd: 0.2,
            reservedCostUsd: 0,
          })
        ).id,
    );
    const res = await call(candidateRoute.DELETE, {
      as: W.members.recruiter,
      method: "DELETE",
      params: { ...ws(), candidateId },
    });
    expect(res.status).toBe(204);
    const runs = await withWorkspace(app.db, { workspaceId: W.id, userId: null }, (s) =>
      s.tx.select().from(schema.workflowRuns),
    );
    expect(runs.map((r) => r.id)).not.toContain(runId);
  });
});
