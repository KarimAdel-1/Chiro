import { randomUUID } from "node:crypto";
import {
  createDatabase,
  getAssessmentDetail,
  getCaptureSettings,
  getCurrentAssessment,
  insertConsent,
  insertInterview,
  insertPersona,
  insertProfile,
  insertSegment,
  listAuditEvents,
  replaceRequirements,
  schema,
  setAiLimits,
  startInterviewSession,
  startPracticeSession,
  transitionSession,
  updateDocument,
  withWorkspace,
  type InterviewSession,
} from "@ii/database";
import type {} from "@ii/database/testing/global-setup";
import { makeInterviewWorkspace, type InterviewWs } from "@ii/database/testing/interviews";
import type { CandidateProfileData, ProfileFact } from "@ii/validation";
import { eq } from "drizzle-orm";
import { afterAll, describe, expect, inject, it } from "vitest";
import { PROMPTS_DIR } from "../index";
import { TIERS, type ModelConfig } from "../config/models";
import { FakeLlmProvider, type FakeStep } from "../providers/fake";
import { createFakeLiveProvider } from "../providers/fake-live";
import type { LlmProvider, ProviderRequest } from "../providers/types";
import { createAiRuntime } from "./runtime";

/**
 * Spec 03 task 5.4: `assessment.analyse` through the real runner, registries, safety layer and
 * database, on the fake provider (no paid call, no network).
 */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 6 });
const db = app.db;

const MODELS = Object.fromEntries(
  TIERS.map((t) => [t, { model: "m-test", fallback: null }]),
) as ModelConfig;
const PRICES = { "m-test": { input: 1, cachedInput: 0.1, output: 4 } };
const LIMITS = { dailyCostLimitUsd: 50, monthlyCostLimitUsd: 500, maxConcurrentRuns: 50 };

const CV = [
  "Jordan Sample",
  "Senior Backend Engineer",
  "Northwind Logistics - Backend Engineer, 2021 - present",
  "Led a team of 5 engineers on the order platform.",
  "Built TypeScript services handling 2 million orders a day.",
].join("\n");

const LINES: [channel: "mic" | "system", text: string][] = [
  ["mic", "Thanks for joining. How is your day going so far?"],
  ["system", "Pretty good, thanks. Ready when you are."],
  ["mic", "Tell me about the TypeScript services you built."],
  [
    "system",
    "I built TypeScript services handling two million orders a day, with queues and retries.",
  ],
  ["mic", "How big was the team you led on the migration?"],
  [
    "system",
    "It was a team of 2 engineers, and I led the PostgreSQL 16 migration of the order service.",
  ],
  ["mic", "How did you design the database schema?"],
  [
    "system",
    "We designed the order tables around the checkout flow and added indexes for reporting.",
  ],
];

let seq = 0;
const fid = () => `f_t${String(++seq).padStart(9, "0")}`;
const sys = (ws: InterviewWs) => ({ workspaceId: ws.workspaceId, userId: null });

type Fixture = InterviewWs & { session: InterviewSession; teamFact: string };

/** A workspace with two must-haves, a CV with a team-size claim, and a finished interview. */
async function fixture(): Promise<Fixture> {
  const ws = await makeInterviewWorkspace(db, `as-${randomUUID().slice(0, 8)}`);
  const fact = (text: string): ProfileFact => {
    const at = CV.indexOf(text);
    return {
      id: fid(),
      text,
      source: { kind: "cv", charStart: at, charEnd: at + text.length, quote: text },
    };
  };
  const team = fact("Led a team of 5 engineers on the order platform.");
  const data: CandidateProfileData = {
    headline: fact("Senior Backend Engineer"),
    skills: [],
    experience: [
      {
        id: "x_000001",
        company: fact("Northwind Logistics"),
        title: fact("Backend Engineer"),
        start: "2021",
        end: "present",
        points: [team, fact("Built TypeScript services handling 2 million orders a day.")],
      },
    ],
    education: [],
    claims: [],
  };
  const session = await withWorkspace(
    db,
    { workspaceId: ws.workspaceId, userId: ws.interviewerId },
    async (s) => {
      await setAiLimits(s, LIMITS);
      await replaceRequirements(s, ws.roleId, [
        { text: "TypeScript services in production", priority: "must" },
        { text: "PostgreSQL schema design", priority: "must" },
        { text: "Kubernetes", priority: "nice" },
      ]);
      const docId = (
        await s.tx
          .select({ id: schema.candidateProfiles.documentId })
          .from(schema.candidateProfiles)
          .where(eq(schema.candidateProfiles.id, ws.profileId))
      )[0]!.id!;
      await updateDocument(s, docId, { status: "extracted", extractedText: CV });
      await insertProfile(s, {
        candidateId: ws.candidateId,
        documentId: docId,
        origin: "ai",
        data: data as Record<string, unknown>,
      });
      const interview = await insertInterview(s, {
        applicationId: ws.applicationId,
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
      let at = 0;
      for (const [i, [channel, text]] of LINES.entries()) {
        await insertSegment(s, started.session.id, {
          seq: i + 1,
          channel,
          startMs: at,
          endMs: at + 4_000,
          speaker: channel === "mic" ? "interviewer" : "system",
          text,
        });
        at += 5_000;
      }
      await transitionSession(s, started.session.id, "syncing", { reason: "ended" });
      return transitionSession(s, started.session.id, "completed");
    },
  );
  return { ...ws, session, teamFact: team.id };
}

/** The fake provider, with some agents answered differently for one test. */
function withOverrides(
  overrides: [name: string, step: FakeStep | ((r: ProviderRequest) => FakeStep)][],
) {
  const base = createFakeLiveProvider();
  const extra = new FakeLlmProvider();
  for (const [name, step] of overrides) extra.on((r) => r.output?.name === name, step);
  const names = new Set(overrides.map(([n]) => n));
  const calls: ProviderRequest[] = [];
  const p: LlmProvider = {
    name: "fake",
    complete: (req, signal) => {
      calls.push(req);
      return names.has(req.output?.name ?? "")
        ? extra.complete(req, signal)
        : base.complete(req, signal);
    },
    stream: (req, signal) => base.stream(req, signal),
    embed: (req, signal) => base.embed(req, signal),
  };
  return { p, calls };
}

async function analyse(
  f: Pick<Fixture, "workspaceId">,
  sessionId: string,
  applicationId: string | null,
  provider: LlmProvider,
) {
  const ai = createAiRuntime({
    db,
    provider,
    models: MODELS,
    prices: PRICES,
    enqueue: async () => {},
    promptsDir: PROMPTS_DIR,
    cancelPollMs: 50,
  });
  const ctx = { workspaceId: f.workspaceId, userId: null };
  const { run } = await ai.runner.start(
    ctx,
    "assessment.analyse",
    { sessionId, applicationId },
    { idempotencyKey: randomUUID() },
  );
  return { run, result: await ai.runner.execute(ctx, run.id) };
}

const detailOf = async (f: Fixture) =>
  withWorkspace(db, sys(f), async (s) => {
    const a = await getCurrentAssessment(s, f.session.id);
    return a ? getAssessmentDetail(s, a.id) : null;
  });

afterAll(async () => {
  await app.close();
});

describe("assessment.analyse (spec 03 Req 2–7, 11)", () => {
  it("stores answer verdicts, CV checks, ratings, policy checks, a draft score and the report, every quote located", async () => {
    const f = await fixture();
    const { run, result } = await analyse(
      f,
      f.session.id,
      f.applicationId,
      createFakeLiveProvider(),
    );
    expect(result).toEqual({ status: "succeeded" });
    const d = (await detailOf(f))!;
    const segText = new Map(
      (await withWorkspace(db, sys(f), (s) => s.tx.select().from(schema.transcriptSegments))).map(
        (x) => [x.id, x.text!],
      ),
    );
    expect(d.assessment).toMatchObject({
      practice: false,
      interviewId: f.session.interviewId,
      applicationId: f.applicationId,
      rubricVersionId: f.versionId,
      workflowRunId: run.id,
      status: "needs_review",
    });
    // Four question–answer pairs; small talk is not applicable; each quote is in its answer.
    // The fake rule without key points: 15+ words is correct, shorter is partially correct.
    expect(d.answers.map((a) => a.verdict)).toEqual([
      "not_applicable",
      "partially_correct",
      "correct",
      "partially_correct",
    ]);
    for (const a of d.answers) {
      expect(a.failed).toBe(false);
      expect(a.keyPointSource).toBe("rubric");
      const answer = a.answerSegmentIds.map((id) => segText.get(id)).join(" ");
      expect(answer).toContain(a.answerQuote);
    }
    // The team-size claim is contradicted, neutrally, with both quotes.
    const team = d.cvChecks.find((c) => c.factId === f.teamFact)!;
    expect(team).toMatchObject({ result: "contradicted", transcriptQuote: "team of 2" });
    expect(team.note).not.toMatch(/\b(lie|false|dishonest|exaggerat)/i);
    // One rating (the fixture rubric's single competency), with located evidence.
    expect(d.ratings).toHaveLength(1);
    expect(d.ratings[0]).toMatchObject({
      target: "competency",
      competencyId: f.competencyId,
      proposedLevel: "meets",
      failed: false,
    });
    for (const e of d.ratings[0]!.evidence) {
      expect(e.evidence.kind).toBe("transcript");
      if (e.evidence.kind === "transcript")
        expect(e.evidence.segmentIds.map((id) => segText.get(id)).join(" ")).toContain(
          e.evidence.quote,
        );
    }
    // Both must-haves checked; the TypeScript one met with evidence.
    expect(d.policyChecks.map((p) => p.criterion)).toEqual(["must_have", "must_have"]);
    expect(d.policyChecks[0]).toMatchObject({
      label: "TypeScript services in production",
      result: "met",
    });
    // Draft score from the proposed level (Meets = 75, full coverage); the AI's ratings count
    // straight away (ADR-030), so the confirmed score equals it until a person changes one.
    expect(d.scores.draft).toMatchObject({
      score: 75,
      coverage: 1,
      formulaVersion: "1",
      policyVersion: "0.0",
    });
    expect(d.scores.confirmed).toMatchObject({ score: 75, coverage: 1 });
    expect(d.report).toMatchObject({ version: 1, status: "draft", critic: { pass: true } });
    expect(d.report!.sections.strengths.length).toBeGreaterThan(0);
    // Audit: IDs and counts only.
    const audit = await withWorkspace(db, sys(f), async (s) =>
      (await listAuditEvents(s, { limit: 50 })).events.find((e) => e.action === "assessment.ready"),
    );
    expect(audit?.metadata).toMatchObject({
      assessmentId: d.assessment.id,
      workflowRunId: run.id,
      practice: false,
    });
    expect(JSON.stringify(audit?.metadata)).not.toMatch(/TypeScript|team of/);
  });

  it("drops quotes that aren't in the transcript and counts them; no evidence means not assessed", async () => {
    const f = await fixture();
    const { p } = withOverrides([
      [
        // ADR-035: one call rates all the role's competencies, keyed c1, c2, …
        "assessment_competencies_assessor",
        {
          kind: "json",
          value: {
            ratings: [
              {
                key: "c1",
                level: "exceeds",
                anchorLevel: "exceeds",
                rationale: "Strong.",
                evidence: [{ quote: "I invented the relational database", supports: true }],
                limitations: [],
              },
            ],
          },
        },
      ],
    ]);
    expect((await analyse(f, f.session.id, f.applicationId, p)).result).toEqual({
      status: "succeeded",
    });
    const d = (await detailOf(f))!;
    expect(d.ratings[0]).toMatchObject({
      proposedLevel: "not_assessed",
      evidence: [],
      rationale: "",
    });
    expect(d.assessment.counts).toMatchObject({ QUOTE_NOT_FOUND: 1, NO_EVIDENCE: 1 });
    expect(d.scores.draft?.score).toBeNull();
  });

  it("a failing assessor degrades to 'Not assessed: analysis failed'; the run still succeeds", async () => {
    const f = await fixture();
    const { p } = withOverrides([
      ["assessment_competencies_assessor", { kind: "error", error: "server", status: 500 }],
    ]);
    expect((await analyse(f, f.session.id, f.applicationId, p)).result).toEqual({
      status: "succeeded",
    });
    const d = (await detailOf(f))!;
    expect(d.ratings[0]).toMatchObject({
      proposedLevel: "not_assessed",
      failed: true,
      limitations: ["Not assessed: analysis failed"],
    });
    expect(d.answers.every((a) => !a.failed)).toBe(true);
    expect(d.assessment.counts.FAILED).toBe(1);
  });

  it("a critic that fails twice: one repair, then the report needs review with the issues", async () => {
    const f = await fixture();
    const issue = {
      section: "strengths",
      index: 0,
      code: "UNSUPPORTED",
      detail: "Not in the findings.",
    };
    const { p, calls } = withOverrides([
      ["assessment_critic", { kind: "json", value: { pass: false, issues: [issue] } }],
    ]);
    expect((await analyse(f, f.session.id, f.applicationId, p)).result).toEqual({
      status: "succeeded",
    });
    const writer = calls.filter((c) => c.output?.name === "assessment_report_writer");
    expect(writer).toHaveLength(2);
    expect(JSON.stringify(writer[1]!.messages)).toContain("UNSUPPORTED");
    const d = (await detailOf(f))!;
    expect(d.report).toMatchObject({
      status: "needs_review",
      critic: { pass: false, issues: [issue] },
    });
  });

  it("budget spent: the run fails and the earlier assessment stays current and unchanged", async () => {
    const f = await fixture();
    expect(
      (await analyse(f, f.session.id, f.applicationId, createFakeLiveProvider())).result.status,
    ).toBe("succeeded");
    const before = (await detailOf(f))!;
    const { p } = withOverrides([
      [
        "assessment_cv_consistency",
        { kind: "json", value: { checks: [] }, usage: { outputTokens: 2_000_000 } },
      ],
    ]);
    const { result } = await analyse(f, f.session.id, f.applicationId, p);
    expect(result).toEqual({ status: "failed", errorCode: "BUDGET_EXCEEDED" });
    const after = (await detailOf(f))!;
    expect(after.assessment.id).toBe(before.assessment.id);
    expect(after.assessment.status).toBe("needs_review");
  });

  it("a re-run supersedes the earlier assessment (D1)", async () => {
    const f = await fixture();
    await analyse(f, f.session.id, f.applicationId, createFakeLiveProvider());
    const first = (await detailOf(f))!.assessment.id;
    await analyse(f, f.session.id, f.applicationId, createFakeLiveProvider());
    const second = (await detailOf(f))!.assessment.id;
    expect(second).not.toBe(first);
    const old = await withWorkspace(db, sys(f), (s) => getAssessmentDetail(s, first));
    expect(old?.assessment.status).toBe("superseded");
  });

  it("refuses a session that isn't completed, or has no candidate speech", async () => {
    const f = await fixture();
    const open = await withWorkspace(
      db,
      { workspaceId: f.workspaceId, userId: f.ownerId },
      async (s) => {
        const persona = await insertPersona(s, {
          roleId: f.roleId,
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
          userId: f.ownerId,
          roleId: f.roleId,
          rubricVersionId: f.versionId,
          personaId: persona.id,
          weakSpots: [],
          retentionDays: 7,
        });
      },
    );
    expect((await analyse(f, open.id, null, createFakeLiveProvider())).result).toEqual({
      status: "failed",
      errorCode: "ASSESSMENT_NOT_COMPLETED",
    });
    await withWorkspace(db, sys(f), (s) =>
      transitionSession(s, open.id, "completed", { reason: "ended" }),
    );
    expect((await analyse(f, open.id, null, createFakeLiveProvider())).result).toEqual({
      status: "failed",
      errorCode: "ASSESSMENT_NO_TRANSCRIPT",
    });
  });

  it("a practice session gets a practice assessment with a draft score only (D13)", async () => {
    const f = await fixture();
    const practice = await withWorkspace(
      db,
      { workspaceId: f.workspaceId, userId: f.ownerId },
      async (s) => {
        const persona = await insertPersona(s, {
          roleId: f.roleId,
          name: "Sam Rivera",
          seniority: "senior",
          background: "Fictional backend engineer.",
          strengths: [],
          gaps: [],
          profile: {
            headline: { id: "f_prac00001", text: "Backend engineer" },
            experience: [
              {
                id: "e_1",
                points: [{ id: "f_prac00002", text: "Led a team of 5 engineers on checkout." }],
              },
            ],
          },
          scriptedAnswers: [],
          origin: "seed",
        });
        const started = await startPracticeSession(s, {
          userId: f.ownerId,
          roleId: f.roleId,
          rubricVersionId: f.versionId,
          personaId: persona.id,
          weakSpots: [],
          retentionDays: 7,
        });
        for (const [i, [channel, text]] of LINES.entries())
          await insertSegment(s, started.id, {
            seq: i + 1,
            channel: channel === "mic" ? "mic" : "synthetic",
            startMs: i * 5_000,
            endMs: i * 5_000 + 4_000,
            speaker: channel === "mic" ? "interviewer" : "candidate",
            text,
          });
        return transitionSession(s, started.id, "completed", { reason: "ended" });
      },
    );
    expect((await analyse(f, practice.id, null, createFakeLiveProvider())).result).toEqual({
      status: "succeeded",
    });
    const d = await withWorkspace(db, sys(f), async (s) => {
      const a = await getCurrentAssessment(s, practice.id);
      return getAssessmentDetail(s, a!.id);
    });
    expect(d?.assessment).toMatchObject({ practice: true, interviewId: null, applicationId: null });
    expect(d?.scores.draft?.applicationId).toBeNull();
    expect(d?.cvChecks.find((c) => c.factId === "f_prac00002")?.result).toBe("contradicted");
  });
});
