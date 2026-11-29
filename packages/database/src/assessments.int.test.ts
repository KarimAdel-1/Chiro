import { randomUUID } from "node:crypto";
import fc from "fast-check";
import { sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createDatabase, type Database } from "./client";
import type { Scope } from "./context";
import {
  acceptAllRatings,
  approveReport,
  confirmedScoresForApplications,
  confirmRating,
  editReport,
  getAssessmentDetail,
  getCurrentAssessment,
  insertAssessment,
  listAssessmentStates,
  overrideVerdict,
  recordRatingOpened,
  upsertScore,
  type NewAssessment,
  type ScoreValues,
} from "./repositories/assessments";
import { deleteCandidate } from "./repositories/candidates";
import { getCaptureSettings } from "./repositories/capture";
import { insertInterview } from "./repositories/interviews";
import {
  combinePolicies,
  getCurrentPolicy,
  insertPolicyVersion,
  listQuestionBankAnswers,
  saveQuestionBankAnswer,
  type NewPolicyVersion,
} from "./repositories/policies";
import {
  insertConsent,
  insertPersona,
  startInterviewSession,
  startPracticeSession,
} from "./repositories/sessions";
import { insertKbDocument } from "./repositories/kb";
import {
  answerEvaluations,
  assessmentReports,
  assessments,
  candidateScores,
  comparisonSummaries,
  competencyRatings,
  cvConsistencyChecks,
  hiringPolicies,
  interviewSessions,
  policyChecks,
  questionBankAnswers,
  type InterviewSession,
} from "./schema";
import {
  inWs as inWsDb,
  makeInterviewWorkspace,
  type InterviewWs,
} from "./testing/interview-fixtures";

/** Spec 03 task 2.4: RLS, FKs, grants, triggers, versions, superseding, cascades, property. */

const urls = inject("db");
let app: ReturnType<typeof createDatabase>;
let db: Database;

const TABLES = [
  hiringPolicies,
  questionBankAnswers,
  assessments,
  answerEvaluations,
  cvConsistencyChecks,
  competencyRatings,
  policyChecks,
  candidateScores,
  assessmentReports,
  comparisonSummaries,
] as const;
const TABLE_NAMES = [
  "hiring_policies",
  "question_bank_answers",
  "assessments",
  "answer_evaluations",
  "cv_consistency_checks",
  "competency_ratings",
  "policy_checks",
  "candidate_scores",
  "assessment_reports",
  "comparison_summaries",
];

const inWs = <T>(ws: { workspaceId: string; ownerId: string }, fn: (s: Scope) => Promise<T>) =>
  inWsDb(db, ws, fn);

async function failure(promise: Promise<unknown>): Promise<{ code?: string }> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "expected the statement to fail").not.toBeNull();
  const cause = (err as { cause?: { code?: string } }).cause;
  return { code: cause?.code ?? (err as { code?: string }).code };
}

async function interviewSession(ws: InterviewWs, at: string): Promise<InterviewSession> {
  return inWs(ws, async (s) => {
    const interview = await insertInterview(s, {
      applicationId: ws.applicationId,
      rubricVersionId: ws.versionId,
      roundType: "technical",
      scheduledAt: new Date(at),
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
    const r = await startInterviewSession(s, {
      interviewId: interview.id,
      consentId: consent.id,
      userId: ws.interviewerId,
      captureMode: "video_call",
      appVersion: "0.1.0",
      device: { os: "win32", arch: "x64" },
    });
    if ("error" in r) throw new Error(r.error);
    return r.session;
  });
}

const score = (v: number | null): ScoreValues => ({
  score: v,
  coverage: 1,
  coverageThreshold: 0.6,
  breakdown: [],
  knockOutFlags: [],
  formulaVersion: "1",
  policyVersion: "0.0",
});

function draft(ws: InterviewWs, session: InterviewSession, practice = false): NewAssessment {
  const seg = randomUUID();
  return {
    sessionId: session.id,
    interviewId: practice ? null : session.interviewId,
    applicationId: practice ? null : ws.applicationId,
    practice,
    rubricVersionId: ws.versionId,
    workspacePolicyId: null,
    rolePolicyId: null,
    policyVersion: "0.0",
    workflowRunId: null,
    counts: { QUOTE_NOT_FOUND: 1 },
    limitations: [],
    createdBy: null,
    answers: [
      {
        questionText: "How would you partition a ledger table?",
        questionSegmentIds: [randomUUID()],
        answerSegmentIds: [seg],
        answerQuote: "by month",
        atMs: 61_000,
        planItemId: null,
        suggestionId: null,
        keyPointSource: "rubric",
        keyPoints: [],
        verdict: "correct",
        right: "Range partitioning by time.",
        missing: "",
        confidence: "high",
        failed: false,
      },
    ],
    cvChecks: [
      {
        factId: "f_ab12cd34",
        cvQuote: "Led a team of 5",
        result: "contradicted",
        transcriptQuote: "a team of 2",
        transcriptSegmentIds: [seg],
        atMs: 90_000,
        note: "Answer describes a team of 2; CV mentions leading 5.",
        failed: false,
      },
    ],
    ratings: [
      {
        target: "competency",
        competencyId: ws.competencyId,
        languageId: null,
        label: "System design",
        weight: 2,
        proposedLevel: "meets",
        anchorLevel: "meets",
        rationale: "Explained trade-offs.",
        evidence: [
          {
            evidence: { kind: "transcript", segmentIds: [seg], quote: "by month", atMs: 61_000 },
            supports: true,
          },
        ],
        limitations: [],
        failed: false,
      },
      {
        target: "language",
        competencyId: null,
        languageId: randomUUID(),
        label: "Language: English (C1)",
        weight: 1,
        proposedLevel: "not_assessed",
        anchorLevel: null,
        rationale: "",
        evidence: [],
        limitations: ["Not assessed: analysis failed"],
        failed: true,
      },
    ],
    policyChecks: [
      {
        criterion: "must_have",
        criterionId: ws.requirementId,
        label: "PostgreSQL in production",
        result: "met",
        evidence: [],
        failed: false,
      },
    ],
    draftScore: score(75),
    report: {
      status: "draft",
      sections: {
        summary: "Clear answers.",
        strengths: [],
        concerns: [],
        jobFit: [],
        openQuestions: [],
      },
      critic: { pass: true, issues: [] },
      blocked: 0,
    },
  };
}

let A: InterviewWs;
let B: InterviewWs;
let aSession: InterviewSession;

beforeAll(async () => {
  app = createDatabase(urls.appUrl);
  db = app.db;
  A = await makeInterviewWorkspace(db, `as${Date.now()}a`);
  B = await makeInterviewWorkspace(db, `as${Date.now()}b`);
  aSession = await interviewSession(A, "2026-11-20T09:00:00Z");
});

afterAll(async () => {
  await app?.close();
});

describe("row-level security and grants on the spec 03 tables", () => {
  it("enables RLS with the isolation policy on every table", async () => {
    const mig = createDatabase(urls.migrationUrl);
    const res = await mig.db.execute<{ table: string; rls: boolean; policies: string[] }>(sql`
      SELECT c.relname AS table, c.relrowsecurity AS rls,
             ARRAY(SELECT p.polname::text FROM pg_policy p WHERE p.polrelid = c.oid) AS policies
      FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE n.nspname = 'public' AND c.relname IN (${sql.join(
        TABLE_NAMES.map((n) => sql`${n}`),
        sql`, `,
      )})`);
    await mig.close();
    expect(res.rows).toHaveLength(TABLE_NAMES.length);
    for (const r of res.rows) {
      expect(r.rls, r.table).toBe(true);
      expect(r.policies).toEqual([`${r.table}_isolation`]);
    }
  });

  it("returns no rows without a workspace, and only the workspace's own rows", async () => {
    await inWs(A, (s) => insertAssessment(s, draft(A, aSession)));
    for (const t of TABLES) expect(await db.select().from(t)).toHaveLength(0);
    const seen = await inWs(B, (s) => s.tx.select().from(assessments));
    expect(seen.every((r) => r.workspaceId === B.workspaceId)).toBe(true);
    expect(await inWs(B, (s) => getCurrentAssessment(s, aSession.id))).toBeNull();
  });

  it("drafts and policy versions are append-only for the app role", async () => {
    for (const stmt of [
      sql`UPDATE hiring_policies SET version = version`,
      sql`DELETE FROM hiring_policies`,
      sql`DELETE FROM assessments`,
      sql`UPDATE answer_evaluations SET verdict = 'incorrect'`,
      sql`UPDATE competency_ratings SET proposed_level = 'exceeds'`,
      sql`UPDATE cv_consistency_checks SET result = 'supported'`,
      sql`UPDATE policy_checks SET result = 'not_met'`,
      sql`UPDATE assessment_reports SET ai_sections = '{}'::jsonb`,
      sql`DELETE FROM candidate_scores`,
      sql`UPDATE question_bank_answers SET key_points = '[]'::jsonb`,
    ]) {
      const f = await failure(inWs(A, (s) => s.tx.execute(stmt)));
      expect(f.code).toBe("42501");
    }
  });
});

describe("foreign keys and checks", () => {
  it("refuses an assessment on another workspace's session or application", async () => {
    const bSession = await interviewSession(B, "2026-11-21T09:00:00Z");
    const f = await failure(
      inWs(A, (s) => insertAssessment(s, { ...draft(A, aSession), sessionId: bSession.id })),
    );
    expect(f.code).toBe("23503");
    const g = await failure(
      inWs(A, (s) =>
        insertAssessment(s, { ...draft(A, aSession), applicationId: B.applicationId }),
      ),
    );
    expect(g.code).toBe("23503");
  });

  it("a practice assessment has no interview or application, and an interview one has both", async () => {
    const f = await failure(
      inWs(A, (s) => insertAssessment(s, { ...draft(A, aSession), practice: true })),
    );
    expect(f.code).toBe("23514");
    const g = await failure(
      inWs(A, (s) => insertAssessment(s, { ...draft(A, aSession), applicationId: null })),
    );
    expect(g.code).toBe("23514");
  });

  it("allows only one current assessment per session", async () => {
    const session = await interviewSession(A, "2026-11-22T09:00:00Z");
    await inWs(A, (s) => insertAssessment(s, draft(A, session)));
    const f = await failure(
      inWs(A, (s) =>
        s.tx.insert(assessments).values({
          workspaceId: A.workspaceId,
          sessionId: session.id,
          interviewId: session.interviewId,
          applicationId: A.applicationId,
          practice: false,
          rubricVersionId: A.versionId,
          policyVersion: "0.0",
        }),
      ),
    );
    expect(f.code).toBe("23505");
  });
});

describe("policy versions (D5, Req 1.3)", () => {
  const base = (over: Partial<NewPolicyVersion> = {}): NewPolicyVersion => ({
    roleId: null,
    baseVersion: 0,
    coverageThreshold: 0.7,
    weights: {},
    mustHaves: null,
    knockOuts: [{ id: randomUUID(), text: "Right to work in the EU" }],
    languages: [],
    rules: [],
    recruitersCanEdit: true,
    createdBy: A.ownerId,
    ...over,
  });

  it("each save is version n+1; a stale base is a conflict; rows can't change (KV008)", async () => {
    const v1 = await inWs(A, (s) => insertPolicyVersion(s, base()));
    expect("policy" in v1 && v1.policy.version).toBe(1);
    const stale = await inWs(A, (s) => insertPolicyVersion(s, base()));
    expect("conflict" in stale && stale.conflict?.version).toBe(1);
    const v2 = await inWs(A, (s) =>
      insertPolicyVersion(s, base({ baseVersion: 1, coverageThreshold: 0.5 })),
    );
    expect("policy" in v2 && v2.policy.version).toBe(2);
    expect((await inWs(A, (s) => getCurrentPolicy(s, null)))?.coverageThreshold).toBe(0.5);

    const mig = createDatabase(urls.migrationUrl);
    const f = await failure(
      mig.db.execute(
        sql`UPDATE hiring_policies SET rules = '[]'::jsonb WHERE workspace_id = ${A.workspaceId}`,
      ),
    );
    await mig.close();
    expect(f.code).toBe("KV008");
  });

  it("role policies: own version line; the effective policy combines both levels", async () => {
    const r1 = await inWs(A, (s) =>
      insertPolicyVersion(
        s,
        base({
          roleId: A.roleId,
          coverageThreshold: null,
          weights: { [A.competencyId]: 4, [randomUUID()]: 9 },
          mustHaves: [A.requirementId, randomUUID()],
          knockOuts: [{ id: randomUUID(), text: "Holds an AWS certification" }],
        }),
      ),
    );
    expect("policy" in r1 && r1.policy.version).toBe(1);
    const [workspace, role] = await inWs(A, (s) =>
      Promise.all([getCurrentPolicy(s, null), getCurrentPolicy(s, A.roleId)]),
    );
    const other = randomUUID();
    const eff = combinePolicies(workspace, role, {
      competencies: [
        { id: A.competencyId, defaultWeight: 1 },
        { id: other, defaultWeight: 2 },
      ],
      mustRequirementIds: [A.requirementId],
      requirementIds: [A.requirementId],
    });
    expect(eff.weights).toEqual({ [A.competencyId]: 4, [other]: 2 });
    expect(eff.mustHaves).toEqual([A.requirementId]); // the unknown ID is dropped
    expect(eff.knockOuts.map((k) => k.text)).toEqual([
      "Right to work in the EU",
      "Holds an AWS certification",
    ]);
    expect(eff.coverageThreshold).toBe(0.5);
    expect(eff.version).toBe("2.1");
    expect(eff.recruitersCanEdit).toBe(true);
  });

  it("with no policy at all: threshold 60 %, default weights, the role's must-haves", () => {
    const eff = combinePolicies(null, null, {
      competencies: [{ id: "c1", defaultWeight: 3 }],
      mustRequirementIds: ["r1"],
      requirementIds: ["r1", "r2"],
    });
    expect(eff).toMatchObject({
      coverageThreshold: 0.6,
      weights: { c1: 3 },
      mustHaves: ["r1"],
      version: "0.0",
    });
  });

  it("question-bank answers are versioned; the latest is current", async () => {
    const doc = await inWs(A, (s) =>
      insertKbDocument(s, {
        kind: "question_bank",
        title: "Backend questions",
        sourceRef: "manual",
        contentHash: "h1",
      }),
    );
    await inWs(A, (s) =>
      saveQuestionBankAnswer(s, {
        kbDocumentId: doc.id,
        chunkRef: "q1",
        keyPoints: ["a"],
        createdBy: A.ownerId,
      }),
    );
    const v2 = await inWs(A, (s) =>
      saveQuestionBankAnswer(s, {
        kbDocumentId: doc.id,
        chunkRef: "q1",
        keyPoints: ["a", "b"],
        createdBy: A.ownerId,
      }),
    );
    expect(v2.version).toBe(2);
    const current = await inWs(A, (s) => listQuestionBankAnswers(s, doc.id));
    expect(current.map((c) => c.keyPoints)).toEqual([["a", "b"]]);
  });
});

describe("storing, reviewing and superseding", () => {
  it("stores every part; a re-run supersedes the earlier assessment (D1)", async () => {
    const session = await interviewSession(A, "2026-11-23T09:00:00Z");
    const first = await inWs(A, (s) => insertAssessment(s, draft(A, session)));
    const detail = await inWs(A, (s) => getAssessmentDetail(s, first.id));
    expect(detail).toMatchObject({
      answers: [{ verdict: "correct" }],
      cvChecks: [{ result: "contradicted" }],
      ratings: [{ proposedLevel: "meets" }, { failed: true, proposedLevel: "not_assessed" }],
      policyChecks: [{ result: "met" }],
      // ADR-030: the AI's ratings count straight away, so the confirmed score equals the draft.
      scores: { draft: { score: 75 }, confirmed: { score: 75 } },
      report: { version: 1, status: "draft" },
    });
    const second = await inWs(A, (s) => insertAssessment(s, draft(A, session)));
    const current = await inWs(A, (s) => getCurrentAssessment(s, session.id));
    expect(current?.id).toBe(second.id);
    const old = await inWs(A, (s) => getAssessmentDetail(s, first.id));
    expect(old?.assessment.status).toBe("superseded");
    const states = await inWs(A, (s) => listAssessmentStates(s, [session.id]));
    expect(states.get(session.id)).toMatchObject({
      assessmentId: second.id,
      reportStatus: "draft",
    });
  });

  it("people's decisions sit next to the AI's; opens are recorded once; nothing is left to accept", async () => {
    const session = await interviewSession(A, "2026-11-24T09:00:00Z");
    const a = await inWs(A, (s) => insertAssessment(s, draft(A, session)));
    const d = (await inWs(A, (s) => getAssessmentDetail(s, a.id)))!;
    const [r1, r2] = d.ratings;
    await inWs(A, (s) => recordRatingOpened(s, a.id, r1!.id));
    const opened = await inWs(A, (s) => recordRatingOpened(s, a.id, r1!.id));
    expect(opened).toEqual([r1!.id]);
    const changed = await inWs(A, (s) =>
      confirmRating(s, a.id, r1!.id, {
        level: "exceeds",
        reason: "Gave two production examples",
        userId: A.interviewerId,
      }),
    );
    expect(changed).toMatchObject({ proposedLevel: "meets", confirmedLevel: "exceeds" });
    // ADR-030: every rating already holds the AI's level, so "accept all" has nothing to fill.
    expect(await inWs(A, (s) => acceptAllRatings(s, a.id, A.interviewerId))).toBe(0);
    const after = (await inWs(A, (s) => getAssessmentDetail(s, a.id)))!;
    expect(after.ratings.find((r) => r.id === r2!.id)?.confirmedLevel).toBe("not_assessed");
    const v = await inWs(A, (s) =>
      overrideVerdict(s, a.id, d.answers[0]!.id, {
        verdict: "partially_correct",
        note: "Missed retention",
        userId: A.interviewerId,
      }),
    );
    expect(v).toMatchObject({ verdict: "correct", humanVerdict: "partially_correct" });
    // A rating of another assessment isn't touched through this one.
    expect(
      await inWs(A, (s) =>
        confirmRating(s, randomUUID(), r1!.id, { level: "below", reason: "x", userId: A.ownerId }),
      ),
    ).toBeNull();
  });

  it("the confirmed score per application comes from the latest current assessment (D9)", async () => {
    const s1 = await interviewSession(A, "2026-11-25T09:00:00Z");
    const s2 = await interviewSession(A, "2026-11-26T09:00:00Z");
    const a1 = await inWs(A, (s) => insertAssessment(s, draft(A, s1)));
    const a2 = await inWs(A, (s) => insertAssessment(s, draft(A, s2)));
    await inWs(A, (s) => upsertScore(s, a1, "confirmed", score(60)));
    // The later session's assessment wins; its AI score (75) counts straight away (ADR-030).
    let map = await inWs(A, (s) => confirmedScoresForApplications(s, [A.applicationId]));
    expect(map.get(A.applicationId)?.score).toBe(75);
    await inWs(A, (s) => upsertScore(s, a2, "confirmed", score(80)));
    await inWs(A, (s) => upsertScore(s, a2, "confirmed", score(85)));
    map = await inWs(A, (s) => confirmedScoresForApplications(s, [A.applicationId]));
    expect(map.get(A.applicationId)?.score).toBe(85);
    // Draft scores never count.
    expect([...map.values()].every((v) => v.kind === "confirmed")).toBe(true);
  });

  it("reports: edits need the revision; approval freezes (KV009); a later edit starts version 2", async () => {
    const session = await interviewSession(A, "2026-11-27T09:00:00Z");
    const a = await inWs(A, (s) => insertAssessment(s, draft(A, session)));
    const sections = {
      summary: "Edited.",
      strengths: [],
      concerns: [],
      jobFit: [],
      openQuestions: [],
    };
    const e1 = await inWs(A, (s) =>
      editReport(s, a.id, { revision: 1, sections, userId: A.interviewerId }),
    );
    expect(e1).toMatchObject({ revision: 2, version: 1 });
    expect(
      await inWs(A, (s) => editReport(s, a.id, { revision: 1, sections, userId: A.interviewerId })),
    ).toBeNull();
    const ok = await inWs(A, (s) =>
      approveReport(s, a.id, { revision: 2, userId: A.interviewerId }),
    );
    expect(ok?.status).toBe("approved");
    expect((await inWs(A, (s) => getAssessmentDetail(s, a.id)))?.assessment.status).toBe(
      "approved",
    );
    const f = await failure(
      inWs(A, (s) =>
        s.tx.execute(sql`UPDATE assessment_reports SET sections = sections WHERE id = ${ok!.id}`),
      ),
    );
    expect(f.code).toBe("KV009");
    const v2 = await inWs(A, (s) =>
      editReport(s, a.id, {
        revision: ok!.revision,
        sections: { ...sections, summary: "Later." },
        userId: A.ownerId,
      }),
    );
    expect(v2).toMatchObject({ version: 2, status: "draft" });
    const d = (await inWs(A, (s) => getAssessmentDetail(s, a.id)))!;
    expect(d.assessment.status).toBe("needs_review");
    expect(d.reportVersions.map((r) => [r.version, r.status])).toEqual([
      [2, "draft"],
      [1, "approved"],
    ]);
  });
});

describe("cascades", () => {
  it("deleting the candidate deletes their assessments and every part", async () => {
    const ws = await makeInterviewWorkspace(db, `asc${Date.now()}`);
    const session = await interviewSession(ws, "2026-11-28T09:00:00Z");
    const a = await inWs(ws, (s) => insertAssessment(s, draft(ws, session)));
    expect(await inWs(ws, (s) => deleteCandidate(s, ws.candidateId))).toBe(true);
    expect(await inWs(ws, (s) => getAssessmentDetail(s, a.id))).toBeNull();
    for (const t of [answerEvaluations, competencyRatings, candidateScores, assessmentReports])
      expect(await inWs(ws, (s) => s.tx.select().from(t))).toHaveLength(0);
  });

  it("deleting a practice session deletes its practice assessment", async () => {
    const practice = await inWs(A, async (s) => {
      const persona = await insertPersona(s, {
        roleId: A.roleId,
        name: "Sam Rivera",
        seniority: "senior",
        background: "Fictional.",
        strengths: [],
        gaps: [],
        profile: {},
        scriptedAnswers: [],
        origin: "seed",
      });
      return startPracticeSession(s, {
        userId: A.ownerId,
        roleId: A.roleId,
        rubricVersionId: A.versionId,
        personaId: persona.id,
        weakSpots: [],
        retentionDays: 7,
      });
    });
    const a = await inWs(A, (s) => insertAssessment(s, draft(A, practice, true)));
    expect(a.practice).toBe(true);
    await inWs(A, (s) => s.tx.delete(interviewSessions).where(sql`id = ${practice.id}`));
    expect(await inWs(A, (s) => getAssessmentDetail(s, a.id))).toBeNull();
  });
});

describe("isolation property (fast-check)", () => {
  it("every workspace lists only its own assessments", async () => {
    const C = await makeInterviewWorkspace(db, `asp${Date.now()}`);
    const sessions = { A: [] as InterviewSession[], C: [] as InterviewSession[] };
    await fc.assert(
      fc.asyncProperty(fc.constantFrom<"A" | "C">("A", "C"), async (which) => {
        const ws = which === "A" ? A : C;
        const day = 1 + sessions.A.length + sessions.C.length;
        const session = await interviewSession(
          ws,
          `2026-12-${String(day).padStart(2, "0")}T09:00:00Z`,
        );
        sessions[which].push(session);
        await inWs(ws, (s) => insertAssessment(s, draft(ws, session)));
        for (const [w, own] of [
          [A, A.workspaceId],
          [C, C.workspaceId],
        ] as const) {
          const rows = await inWs(w, (s) => s.tx.select().from(assessments));
          if (!rows.every((r) => r.workspaceId === own)) return false;
        }
        return true;
      }),
      { numRuns: 8 },
    );
  });
});
