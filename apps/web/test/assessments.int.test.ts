import {
  createDatabase,
  getCaptureSettings,
  insertAssessment,
  insertConsent,
  insertMembership,
  listAuditEvents,
  listCompetencies,
  startInterviewSession,
  transitionSession,
  upsertUser,
  withWorkspace,
  type NewAssessment,
} from "@ii/database";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as answerVerdict from "@/app/api/v1/workspaces/[workspaceId]/assessments/[assessmentId]/answers/[answerId]/route";
import * as policyCheck from "@/app/api/v1/workspaces/[workspaceId]/assessments/[assessmentId]/policy-checks/[checkId]/route";
import * as ratingsAcceptAll from "@/app/api/v1/workspaces/[workspaceId]/assessments/[assessmentId]/ratings/accept-all/route";
import * as ratingOpen from "@/app/api/v1/workspaces/[workspaceId]/assessments/[assessmentId]/ratings/[ratingId]/open/route";
import * as ratingConfirm from "@/app/api/v1/workspaces/[workspaceId]/assessments/[assessmentId]/ratings/[ratingId]/route";
import * as reportApprove from "@/app/api/v1/workspaces/[workspaceId]/assessments/[assessmentId]/report/approve/route";
import * as reportEdit from "@/app/api/v1/workspaces/[workspaceId]/assessments/[assessmentId]/report/route";
import * as reportPdf from "@/app/api/v1/workspaces/[workspaceId]/interviews/[interviewId]/report-pdf/route";
import * as applicationScore from "@/app/api/v1/workspaces/[workspaceId]/applications/[applicationId]/score/route";
import * as candidatesRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/route";
import * as sessionAssessment from "@/app/api/v1/workspaces/[workspaceId]/sessions/[sessionId]/assessment/route";
import { listReportItems } from "@/server/services/assessments";
import { call, makeWorkspace, newUser, type Member, type WorkspaceFixture } from "./helpers";
import { makeCandidate, makeRole, scheduleAs, type RoleSetup } from "./interview-fixtures";

/** Spec 03 task 6.6: who sees what (D7), reasons, the accept-all and approve gates, the score. */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 4 });

let W: WorkspaceFixture;
let role: RoleSetup;
let applicationId: string;
let sessionId: string;
let assessmentId: string;
let otherInterviewer: Member;
let ids: { answer: string; ratings: string[]; knockOut: string };
let interviewIdOf: string;

const sys = () => ({ workspaceId: W.id, userId: null });

beforeAll(async () => {
  W = await makeWorkspace(app.db, "rev");
  role = await makeRole(W, { hiringManagerIds: [W.members.hiring_manager.userId] });
  applicationId = (await makeCandidate(app.db, W, role.roleId, { cv: false })).applicationId;
  const interviewId = (
    await scheduleAs(W.members.owner, W, applicationId, [W.members.interviewer.userId])
  ).body.interview.id as string;
  interviewIdOf = interviewId;
  const user = newUser("rev-int2");
  const userId = await upsertUser(app.db, { ...user, displayName: user.name });
  const membershipId = await withWorkspace(
    app.db,
    sys(),
    async (s) => (await insertMembership(s, { userId, role: "interviewer" })).id,
  );
  otherInterviewer = { ...user, userId, membershipId, role: "interviewer" };

  const interviewer = W.members.interviewer.userId;
  await withWorkspace(app.db, { workspaceId: W.id, userId: interviewer }, async (s) => {
    const { notice } = await getCaptureSettings(s);
    const consent = await insertConsent(s, {
      interviewId,
      noticeVersionId: notice.id,
      consentMode: notice.consentMode,
      outcome: "confirmed",
      candidateAgreement: notice.consentMode === "explicit_agreement" ? "agreed" : "not_asked",
      recordedBy: interviewer,
    });
    const started = await startInterviewSession(s, {
      interviewId,
      consentId: consent.id,
      userId: interviewer,
      captureMode: "video_call",
      appVersion: "0.1.0",
      device: { os: "win32", arch: "x64" },
    });
    if ("error" in started) throw new Error(started.error);
    sessionId = started.session.id;
    await transitionSession(s, sessionId, "syncing", { reason: "ended" });
    await transitionSession(s, sessionId, "completed");
    const [competency] = await listCompetencies(s, [role.versionId]);
    const draft: NewAssessment = {
      sessionId,
      interviewId,
      applicationId,
      practice: false,
      rubricVersionId: role.versionId,
      workspacePolicyId: null,
      rolePolicyId: null,
      policyVersion: "0.0",
      workflowRunId: null,
      counts: { QUOTE_NOT_FOUND: 1 },
      limitations: [],
      createdBy: null,
      answers: [
        {
          questionText: "How would you design the order tables?",
          questionSegmentIds: [],
          answerSegmentIds: [],
          answerQuote: "around the checkout flow",
          atMs: 60_000,
          planItemId: null,
          suggestionId: null,
          keyPointSource: "rubric",
          keyPoints: [],
          verdict: "correct",
          right: "Normalised design.",
          missing: "",
          confidence: "high",
          failed: false,
        },
      ],
      cvChecks: [],
      ratings: [
        {
          target: "competency",
          competencyId: competency!.id,
          languageId: null,
          label: "Database design",
          weight: 3,
          proposedLevel: "meets",
          anchorLevel: "meets",
          rationale: "Explained trade-offs.",
          evidence: [],
          limitations: [],
          failed: false,
        },
        {
          target: "language",
          competencyId: null,
          languageId: "00000000-0000-4000-8000-000000000001",
          label: "Language: English (C1)",
          weight: 1,
          proposedLevel: "exceeds",
          anchorLevel: "exceeds",
          rationale: "Clear.",
          evidence: [],
          limitations: [],
          failed: false,
        },
      ],
      policyChecks: [
        {
          criterion: "knock_out",
          criterionId: "k-aws",
          label: "AWS certification",
          result: "unknown",
          evidence: [],
          failed: false,
        },
      ],
      draftScore: {
        score: 81,
        coverage: 1,
        coverageThreshold: 0.6,
        breakdown: [],
        knockOutFlags: [],
        formulaVersion: "1",
        policyVersion: "0.0",
      },
      report: {
        status: "draft",
        sections: {
          summary: "Clear answers on design.",
          strengths: [],
          concerns: [],
          jobFit: [],
          openQuestions: [],
        },
        critic: { pass: true, issues: [] },
        blocked: 0,
      },
    };
    assessmentId = (await insertAssessment(s, draft)).id;
  });
  const view = (
    await call(sessionAssessment.GET, {
      as: W.members.owner,
      params: { workspaceId: W.id, sessionId },
    })
  ).body;
  ids = {
    answer: view.assessment.answers[0].id,
    ratings: view.assessment.ratings.map((r: { id: string }) => r.id),
    knockOut: view.assessment.policyChecks[0].id,
  };
});

afterAll(async () => {
  await app.close();
});

const p = () => ({ workspaceId: W.id, assessmentId });
const get = (as: Member) =>
  call(sessionAssessment.GET, { as, params: { workspaceId: W.id, sessionId } });

describe("who sees what (D7)", () => {
  it("the assigned interviewer, recruiters and owners review drafts with the draft score", async () => {
    for (const m of [W.members.interviewer, W.members.recruiter, W.members.owner]) {
      const res = await get(m);
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ state: "needs_review", canStart: false });
      expect(res.body.assessment).toMatchObject({
        mode: "review",
        scores: { draft: { score: 81 } },
      });
      expect(res.body.assessment.ratings[0].proposed).toBe("meets");
      expect(res.body.assessment.answers[0].ai.verdict).toBe("correct");
    }
  });

  it("an interviewer who isn't assigned gets 404; a hiring manager sees nothing before approval", async () => {
    expect((await get(otherInterviewer)).status).toBe(404);
    const hm = await get(W.members.hiring_manager);
    expect(hm.status).toBe(200);
    expect(hm.body).toMatchObject({ state: "needs_review", assessment: null, canStart: false });
  });

  it("starting the analysis needs AI (off in these tests) and a reviewer", async () => {
    const res = await call(sessionAssessment.POST, {
      as: W.members.owner,
      method: "POST",
      params: { workspaceId: W.id, sessionId },
      body: {},
    });
    expect(res.status).toBe(503);
    expect(
      (
        await call(sessionAssessment.POST, {
          as: W.members.hiring_manager,
          method: "POST",
          params: { workspaceId: W.id, sessionId },
          body: {},
        })
      ).status,
    ).toBe(403);
  });
});

describe("reviewing (FR-604, FR-611, Req 7.4, D11)", () => {
  it("an override sits next to the AI verdict", async () => {
    const res = await call(answerVerdict.PATCH, {
      as: W.members.interviewer,
      method: "PATCH",
      params: { ...p(), answerId: ids.answer },
      body: { verdict: "partially_correct", note: "Missed indexing." },
    });
    expect(res.status).toBe(200);
    expect(res.body.assessment.answers[0]).toMatchObject({
      verdict: "partially_correct",
      ai: { verdict: "correct" },
      human: { verdict: "partially_correct", note: "Missed indexing." },
    });
  });

  it("a changed level needs a reason; the confirmed score follows confirmed levels only", async () => {
    const params = { ...p(), ratingId: ids.ratings[0]! };
    const noReason = await call(ratingConfirm.PATCH, {
      as: W.members.interviewer,
      method: "PATCH",
      params,
      body: { level: "exceeds" },
    });
    expect(noReason.status).toBe(400);
    const ok = await call(ratingConfirm.PATCH, {
      as: W.members.interviewer,
      method: "PATCH",
      params,
      body: { level: "exceeds", reason: "Two production examples with numbers." },
    });
    expect(ok.status).toBe(200);
    // One of four weight units unconfirmed: coverage 75 %, score from the confirmed one only.
    expect(ok.body.assessment.scores.confirmed).toMatchObject({ score: 100, coverage: 0.75 });
    expect(ok.body.assessment.ratings[0]).toMatchObject({
      confirmed: "exceeds",
      proposed: "meets",
      changeReason: "Two production examples with numbers.",
    });
  });

  it("approval needs every rating confirmed; accept all needs every rating opened", async () => {
    const approve = await call(reportApprove.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: p(),
      body: { revision: 1 },
    });
    expect(approve.status).toBe(409);
    expect(approve.body.error.code).toBe("RATINGS_UNCONFIRMED");
    const early = await call(ratingsAcceptAll.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: p(),
    });
    expect(early.body.error.code).toBe("RATINGS_NOT_OPENED");
    await call(ratingOpen.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: { ...p(), ratingId: ids.ratings[1]! },
    });
    const all = await call(ratingsAcceptAll.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: p(),
    });
    expect(all.status).toBe(200);
    expect(all.body.assessment.ratings.map((r: { confirmed: string }) => r.confirmed)).toEqual([
      "exceeds",
      "exceeds",
    ]);
    expect(all.body.assessment.scores.confirmed).toMatchObject({ score: 100, coverage: 1 });
  });

  it("a knock-out confirmed as not met is a flag beside the score, never a change to it", async () => {
    const res = await call(policyCheck.PATCH, {
      as: W.members.interviewer,
      method: "PATCH",
      params: { ...p(), checkId: ids.knockOut },
      body: { result: "not_met" },
    });
    expect(res.body.assessment.scores.confirmed).toMatchObject({
      score: 100,
      knockOutFlags: [{ id: "k-aws", label: "AWS certification" }],
    });
  });

  it("edits need the current revision; approval freezes the report; a later edit is version 2", async () => {
    const sections = {
      summary: "Edited summary.",
      strengths: [],
      concerns: [],
      jobFit: [],
      openQuestions: [],
      verdict: "Suitable for a mid-level role.",
    };
    const pdf = (as: Member) =>
      call(reportPdf.GET, { as, params: { workspaceId: W.id, interviewId: interviewIdOf } });
    // D16: no PDF before approval, for anyone.
    expect((await pdf(W.members.interviewer)).status).toBe(404);
    expect((await pdf(W.members.hiring_manager)).status).toBe(404);
    const stale = await call(reportEdit.PUT, {
      as: W.members.interviewer,
      method: "PUT",
      params: p(),
      body: { sections, revision: 9 },
    });
    expect(stale.body.error.code).toBe("REPORT_STALE");
    const edited = await call(reportEdit.PUT, {
      as: W.members.interviewer,
      method: "PUT",
      params: p(),
      body: { sections, revision: 1 },
    });
    expect(edited.body.assessment.report).toMatchObject({
      revision: 2,
      sections: { summary: "Edited summary.", verdict: "Suitable for a mid-level role." },
    });
    const approved = await call(reportApprove.POST, {
      as: W.members.interviewer,
      method: "POST",
      params: p(),
      body: { revision: 2 },
    });
    expect(approved.status).toBe(200);
    expect(approved.body).toMatchObject({
      state: "approved",
      assessment: { status: "approved", report: { status: "approved" } },
    });

    // D16: the approved report downloads as a PDF, for the reviewer and the hiring manager.
    for (const who of [W.members.interviewer, W.members.hiring_manager]) {
      const res = await pdf(who);
      expect(res.status).toBe(200);
      expect(res.headers.get("content-type")).toBe("application/pdf");
      // An ASCII name plus the real one (RFC 5987), so non-Latin names never break the header.
      expect(res.headers.get("content-disposition")).toMatch(
        /^attachment; filename="[A-Za-z0-9_.-]+_Interview_Report\.pdf"; filename\*=UTF-8''\S+_Interview_Report\.pdf$/,
      );
      expect(String(res.body).startsWith("%PDF-")).toBe(true);
    }
    expect((await pdf(otherInterviewer)).status).toBe(404);

    // The hiring manager now sees the approved report and confirmed values only.
    const hm = (await get(W.members.hiring_manager)).body.assessment;
    expect(hm.mode).toBe("read");
    expect(hm.scores).toMatchObject({ draft: null, confirmed: { score: 100 } });
    expect(hm.ratings.every((r: { proposed: unknown }) => r.proposed === null)).toBe(true);
    expect(hm.answers[0].ai).toBeNull();
    expect(hm.report.aiSections).toBeNull();
    expect(hm.counts).toEqual({});

    // Req 7.4: the approved review is frozen; ratings can't change underneath it.
    const frozen = await call(ratingConfirm.PATCH, {
      as: W.members.owner,
      method: "PATCH",
      params: { ...p(), ratingId: ids.ratings[0]! },
      body: { level: "below", reason: "Changed my mind after approval." },
    });
    expect(frozen.status).toBe(409);
    expect(frozen.body.error.code).toBe("REPORT_APPROVED");

    const later = await call(reportEdit.PUT, {
      as: W.members.owner,
      method: "PUT",
      params: p(),
      body: {
        sections: { ...sections, summary: "After approval." },
        revision: approved.body.assessment.report.revision,
      },
    });
    expect(later.body.assessment.report).toMatchObject({ version: 2, status: "draft" });
    expect(
      later.body.assessment.reportVersions.map((v: { version: number; status: string }) => [
        v.version,
        v.status,
      ]),
    ).toEqual([
      [2, "draft"],
      [1, "approved"],
    ]);
  });

  it("audits decisions with IDs and levels, never text", async () => {
    const events = await withWorkspace(
      app.db,
      sys(),
      async (s) => (await listAuditEvents(s, { limit: 100 })).events,
    );
    const actions = events.map((e) => e.action);
    for (const a of [
      "assessment.verdict_overridden",
      "assessment.rating_changed",
      "assessment.ratings_accepted",
      "assessment.policy_check_reviewed",
      "assessment.report_edited",
      "report.approved",
    ])
      expect(actions).toContain(a);
    expect(JSON.stringify(events.map((e) => e.metadata))).not.toMatch(
      /production examples|Edited summary|Missed indexing/,
    );
  });
});

describe("reports list (task 6.3)", () => {
  it("lists the interview's report for reviewers; hiring managers only once approved", async () => {
    const owner = await withWorkspace(
      app.db,
      { workspaceId: W.id, userId: W.members.owner.userId },
      (s) => listReportItems(s, "owner"),
    );
    expect(owner).toEqual([
      expect.objectContaining({ assessmentId, status: "draft", version: 2, confirmedScore: 100 }),
    ]);
    const hm = await withWorkspace(
      app.db,
      { workspaceId: W.id, userId: W.members.hiring_manager.userId },
      (s) => listReportItems(s, "hiring_manager"),
    );
    // Version 2 is a draft, but version 1 was approved: the hiring manager sees it as approved.
    expect(hm).toEqual([
      expect.objectContaining({ assessmentId, status: "approved", summary: "" }),
    ]);
    const other = await withWorkspace(
      app.db,
      { workspaceId: W.id, userId: otherInterviewer.userId },
      (s) => listReportItems(s, "interviewer"),
    );
    expect(other).toEqual([]);
  });
});

describe("application score (D9)", () => {
  it("returns the confirmed score only; interviewers can't read it", async () => {
    const res = await call(applicationScore.GET, {
      as: W.members.hiring_manager,
      params: { workspaceId: W.id, applicationId },
    });
    expect(res.status).toBe(200);
    expect(res.body.score).toMatchObject({ score: 100, assessmentId });
    expect(
      (
        await call(applicationScore.GET, {
          as: W.members.interviewer,
          params: { workspaceId: W.id, applicationId },
        })
      ).status,
    ).toBe(403);
  });

  it("the candidates list shows the confirmed score and can sort by it (Req 6.6)", async () => {
    const other = await makeCandidate(app.db, W, role.roleId, { cv: false, name: "Zed Example" });
    const res = await call(candidatesRoute.GET, {
      as: W.members.recruiter,
      path: `/api/v1/workspaces/${W.id}/candidates?sort=score`,
      params: { workspaceId: W.id },
    });
    expect(res.status).toBe(200);
    const rows = res.body.rows as {
      application: { id: string; score: { value: number | null; state: string } } | null;
    }[];
    expect(rows[0]!.application).toMatchObject({
      id: applicationId,
      score: { value: 100, state: "confirmed" },
    });
    expect(
      rows.find((r) => r.application?.id === other.applicationId)?.application?.score,
    ).toMatchObject({ value: null, state: "not_interviewed" });
  });
});
