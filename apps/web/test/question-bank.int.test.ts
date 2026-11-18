import { createDatabase, listAuditEvents, withWorkspace } from "@ii/database";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as workspacePolicy from "@/app/api/v1/workspaces/[workspaceId]/policy/route";
import * as question from "@/app/api/v1/workspaces/[workspaceId]/question-bank/[questionId]/route";
import * as bank from "@/app/api/v1/workspaces/[workspaceId]/question-bank/route";
import { call, makeWorkspace, type WorkspaceFixture } from "./helpers";

/** Spec 03 task 3.3: the written question bank (add, edit, delete), editors only (D6), audit. */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });

let W: WorkspaceFixture;
type Member = WorkspaceFixture["members"][keyof WorkspaceFixture["members"]];

beforeAll(async () => {
  W = await makeWorkspace(app.db, "qbank");
});

afterAll(async () => {
  await app.close();
});

const get = (as: Member) => call(bank.GET, { as, params: { workspaceId: W.id } });
const add = (as: Member, body: unknown) =>
  call(bank.POST, { as, method: "POST", params: { workspaceId: W.id }, body });
const patch = (as: Member, questionId: string, body: unknown) =>
  call(question.PATCH, {
    as,
    method: "PATCH",
    params: { workspaceId: W.id, questionId },
    body,
  });
const del = (as: Member, questionId: string) =>
  call(question.DELETE, { as, method: "DELETE", params: { workspaceId: W.id, questionId } });

describe("question bank", () => {
  let first: string;

  it("is empty before the first question; only the owner can edit by default", async () => {
    const owner = await get(W.members.owner);
    expect(owner.status).toBe(200);
    expect(owner.body.bank).toEqual({ canEdit: true, questions: [] });
    const interviewer = await get(W.members.interviewer);
    expect(interviewer.body.bank.canEdit).toBe(false);
  });

  it("the owner adds questions with key points, kept in order", async () => {
    const a = await add(W.members.owner, {
      text: "How would you find out why a page got slow after a release?",
      keyPoints: ["Compare before and after", "Profile the slow path"],
    });
    expect(a.status).toBe(200);
    const b = await add(W.members.owner, {
      text: "Tell me about an on-call night.",
      keyPoints: [],
    });
    expect(b.body.bank.questions.map((q: { text: string }) => q.text)).toEqual([
      "How would you find out why a page got slow after a release?",
      "Tell me about an on-call night.",
    ]);
    first = b.body.bank.questions[0].id;
    expect(b.body.bank.questions[0]).toMatchObject({
      keyPoints: ["Compare before and after", "Profile the slow path"],
      version: 1,
    });
    expect(b.body.bank.questions[1]).toMatchObject({ keyPoints: [], version: 0 });
  });

  it("an edit changes the text and saves a new key-point version only when the points change", async () => {
    const same = await patch(W.members.owner, first, {
      text: "How would you find out why a page became slow after a release?",
      keyPoints: ["Compare before and after", "Profile the slow path"],
    });
    expect(same.status).toBe(200);
    expect(same.body.bank.questions[0]).toMatchObject({
      text: "How would you find out why a page became slow after a release?",
      version: 1,
    });
    const changed = await patch(W.members.owner, first, {
      text: "How would you find out why a page became slow after a release?",
      keyPoints: ["Compare before and after", "Profile the slow path", "Roll back if users hurt"],
    });
    expect(changed.body.bank.questions[0]).toMatchObject({ version: 2 });
    expect(changed.body.bank.questions[0].keyPoints).toHaveLength(3);
  });

  it("interviewers and recruiters can read but not edit; recruiters edit once the owner allows it", async () => {
    expect(
      (await add(W.members.interviewer, { text: "A new question", keyPoints: [] })).status,
    ).toBe(403);
    expect((await del(W.members.recruiter, first)).status).toBe(403);
    expect((await get(W.members.interviewer)).body.bank.questions).toHaveLength(2);

    const allow = await call(workspacePolicy.PUT, {
      as: W.members.owner,
      method: "PUT",
      params: { workspaceId: W.id },
      body: {
        coverageThreshold: 0.6,
        knockOuts: [],
        languages: [],
        rules: [],
        recruitersCanEdit: true,
        baseVersion: 0,
      },
    });
    expect(allow.status).toBe(200);
    const byRecruiter = await add(W.members.recruiter, {
      text: "How do you keep a migration safe?",
      keyPoints: ["Backwards compatible first"],
    });
    expect(byRecruiter.status).toBe(200);
    expect(byRecruiter.body.bank.questions).toHaveLength(3);
  });

  it("validates input; an unknown question is not found", async () => {
    expect((await add(W.members.owner, { text: "Hi", keyPoints: [] })).status).toBe(400);
    expect(
      (await add(W.members.owner, { text: "Long enough", keyPoints: Array(7).fill("x") })).status,
    ).toBe(400);
    const missing = await patch(W.members.owner, "00000000-0000-4000-8000-000000000000", {
      text: "Does not exist",
      keyPoints: [],
    });
    expect(missing.status).toBe(404);
  });

  it("the owner deletes a question; every change is audited without the question text", async () => {
    const res = await del(W.members.owner, first);
    expect(res.status).toBe(200);
    expect(res.body.bank.questions.map((q: { id: string }) => q.id)).not.toContain(first);

    const events = await withWorkspace(app.db, { workspaceId: W.id, userId: null }, async (s) =>
      (await listAuditEvents(s, { limit: 50 })).events.filter((e) =>
        e.action.startsWith("question_bank.question_"),
      ),
    );
    expect(events.map((e) => e.action).sort()).toEqual([
      "question_bank.question_added",
      "question_bank.question_added",
      "question_bank.question_added",
      "question_bank.question_deleted",
      "question_bank.question_updated",
      "question_bank.question_updated",
    ]);
    expect(JSON.stringify(events.map((e) => e.metadata))).not.toContain("slow");
  });
});
