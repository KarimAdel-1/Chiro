import { and, asc, desc, eq, inArray, isNull, ne, sql } from "drizzle-orm";
import type { KnockOutFlag, PolicyResult, RatingLevel } from "@ii/shared";
import type {
  AnswerVerdict,
  CriticIssue,
  CvCheckResult,
  Evidence,
  RatingEvidence,
  ReportSections,
} from "@ii/validation";
import type { Scope } from "../context";
import {
  answerEvaluations,
  assessmentReports,
  assessments,
  candidateScores,
  comparisonSummaries,
  competencyRatings,
  cvConsistencyChecks,
  policyChecks,
  type AnswerEvaluation,
  type Assessment,
  type AssessmentReport,
  type CandidateScore,
  type ComparisonSummary,
  type CompetencyRating,
  type CvConsistencyCheck,
  type PolicyCheck,
  type ScoreBreakdownLine,
} from "../schema";

/**
 * The post-interview assessment (spec 03 design "Data model"): the analysis stores its drafts in
 * one transaction; people's confirmations are written next to them, never over them (FR-605).
 * Every function takes a `Scope` and filters on its workspace as well as RLS.
 */

const ws = (scope: Scope) => scope.ctx.workspaceId;

/* ------------------------------------------------------------------------------- storing */

export type NewAnswerEvaluation = {
  questionText: string;
  questionSegmentIds: string[];
  answerSegmentIds: string[];
  answerQuote: string;
  atMs: number;
  planItemId: string | null;
  suggestionId: string | null;
  keyPointSource: "bank" | "plan" | "suggestion" | "rubric";
  keyPoints: string[];
  verdict: AnswerVerdict;
  right: string;
  missing: string;
  confidence: "low" | "medium" | "high";
  /** ADR-033: how much the interviewer helped; absent from v1 evaluations. */
  guidance?: "none" | "light" | "substantial" | null;
  interviewerSupplied?: string;
  failed: boolean;
};

export type NewCvCheck = {
  factId: string;
  cvQuote: string;
  result: CvCheckResult;
  transcriptQuote: string | null;
  transcriptSegmentIds: string[];
  atMs: number | null;
  note: string;
  failed: boolean;
};

export type NewRating = {
  target: "competency" | "language";
  competencyId: string | null;
  languageId: string | null;
  label: string;
  weight: number;
  proposedLevel: RatingLevel;
  anchorLevel: string | null;
  rationale: string;
  evidence: RatingEvidence[];
  limitations: string[];
  failed: boolean;
};

export type NewPolicyCheck = {
  criterion: "must_have" | "knock_out";
  criterionId: string;
  label: string;
  result: PolicyResult;
  evidence: Evidence[];
  failed: boolean;
};

export type ScoreValues = {
  score: number | null;
  coverage: number;
  coverageThreshold: number;
  breakdown: ScoreBreakdownLine[];
  knockOutFlags: KnockOutFlag[];
  formulaVersion: string;
  policyVersion: string;
};

export type NewAssessment = {
  sessionId: string;
  interviewId: string | null;
  applicationId: string | null;
  practice: boolean;
  rubricVersionId: string;
  workspacePolicyId: string | null;
  rolePolicyId: string | null;
  policyVersion: string;
  workflowRunId: string | null;
  counts: Record<string, number>;
  limitations: string[];
  createdBy: string | null;
  answers: NewAnswerEvaluation[];
  cvChecks: NewCvCheck[];
  ratings: NewRating[];
  policyChecks: NewPolicyCheck[];
  draftScore: ScoreValues;
  report: {
    status: "draft" | "needs_review";
    sections: ReportSections;
    critic: { pass: boolean; issues: CriticIssue[] };
    blocked: number;
  };
};

/**
 * Store a finished analysis (design.md "Workflow", store node): the session's current assessment
 * becomes `superseded` (D1) and the new one with all its parts is written. Run inside the
 * caller's transaction so it lands all at once.
 */
export async function insertAssessment(scope: Scope, a: NewAssessment): Promise<Assessment> {
  await supersedeCurrent(scope, a.sessionId);
  const [row] = await scope.tx
    .insert(assessments)
    .values({
      workspaceId: ws(scope),
      sessionId: a.sessionId,
      interviewId: a.interviewId,
      applicationId: a.applicationId,
      practice: a.practice,
      rubricVersionId: a.rubricVersionId,
      workspacePolicyId: a.workspacePolicyId,
      rolePolicyId: a.rolePolicyId,
      policyVersion: a.policyVersion,
      workflowRunId: a.workflowRunId,
      counts: a.counts,
      limitations: a.limitations,
      createdBy: a.createdBy,
    })
    .returning();
  const assessment = row!;
  const base = { workspaceId: ws(scope), assessmentId: assessment.id };
  if (a.answers.length)
    await scope.tx
      .insert(answerEvaluations)
      .values(a.answers.map((x, position) => ({ ...base, ...x, position })));
  if (a.cvChecks.length)
    await scope.tx
      .insert(cvConsistencyChecks)
      .values(a.cvChecks.map((x, position) => ({ ...base, ...x, position })));
  // ADR-030: the AI's level counts as confirmed straight away (confirmedBy null = the AI); a
  // person can still change it, with a reason, until the report is approved.
  const now = new Date();
  if (a.ratings.length)
    await scope.tx.insert(competencyRatings).values(
      a.ratings.map((x, position) => ({
        ...base,
        ...x,
        position,
        confirmedLevel: x.proposedLevel,
        confirmedAt: now,
      })),
    );
  if (a.policyChecks.length)
    await scope.tx
      .insert(policyChecks)
      .values(a.policyChecks.map((x, position) => ({ ...base, ...x, position })));
  for (const kind of ["draft", "confirmed"] as const)
    await scope.tx.insert(candidateScores).values({
      ...base,
      applicationId: a.applicationId,
      kind,
      ...a.draftScore,
    });
  await scope.tx.insert(assessmentReports).values({
    ...base,
    version: 1,
    status: a.report.status,
    aiSections: a.report.sections,
    sections: a.report.sections,
    critic: a.report.critic,
    blocked: a.report.blocked,
  });
  return assessment;
}

/** Mark the session's current assessment superseded (a re-run, D1). */
export async function supersedeCurrent(scope: Scope, sessionId: string): Promise<void> {
  await scope.tx
    .update(assessments)
    .set({ status: "superseded", supersededAt: new Date(), updatedAt: new Date() })
    .where(
      and(
        eq(assessments.workspaceId, ws(scope)),
        eq(assessments.sessionId, sessionId),
        ne(assessments.status, "superseded"),
      ),
    );
}

/**
 * Completed sessions of the last `sinceHours` with transcript text, no assessment and no
 * `assessment.analyse` run yet (D15): the sweep starts their analysis. A failed run isn't
 * retried here; a reviewer starts it again.
 */
export async function listSessionsAwaitingAssessment(
  scope: Scope,
  opts: { sinceHours: number; limit?: number },
): Promise<string[]> {
  const res = await scope.tx.execute<{ id: string }>(sql`
    SELECT s.id FROM interview_sessions s
    WHERE s.workspace_id = ${ws(scope)}
      AND s.status = 'completed'
      AND s.ended_at > now() - make_interval(hours => ${opts.sinceHours})
      AND NOT EXISTS (SELECT 1 FROM assessments a WHERE a.workspace_id = s.workspace_id AND a.session_id = s.id)
      AND NOT EXISTS (
        SELECT 1 FROM workflow_runs r
        WHERE r.workspace_id = s.workspace_id AND r.type = 'assessment.analyse'
          AND r.input_ref ->> 'sessionId' = s.id::text)
      AND EXISTS (
        SELECT 1 FROM transcript_segments t
        WHERE t.workspace_id = s.workspace_id AND t.session_id = s.id AND t.text IS NOT NULL)
    ORDER BY s.ended_at
    LIMIT ${opts.limit ?? 50}`);
  return res.rows.map((r) => r.id);
}

/* ------------------------------------------------------------------------------- reading */

export type AssessmentDetail = {
  assessment: Assessment;
  answers: AnswerEvaluation[];
  cvChecks: CvConsistencyCheck[];
  ratings: CompetencyRating[];
  policyChecks: PolicyCheck[];
  scores: { draft: CandidateScore | null; confirmed: CandidateScore | null };
  report: AssessmentReport | null;
  /** Every version, newest first (approved ones are immutable). */
  reportVersions: Pick<AssessmentReport, "id" | "version" | "status" | "approvedAt">[];
};

export async function getAssessment(scope: Scope, id: string): Promise<Assessment | null> {
  const [row] = await scope.tx
    .select()
    .from(assessments)
    .where(and(eq(assessments.workspaceId, ws(scope)), eq(assessments.id, id)));
  return row ?? null;
}

/** The session's current (not superseded) assessment. */
export async function getCurrentAssessment(
  scope: Scope,
  sessionId: string,
): Promise<Assessment | null> {
  const [row] = await scope.tx
    .select()
    .from(assessments)
    .where(
      and(
        eq(assessments.workspaceId, ws(scope)),
        eq(assessments.sessionId, sessionId),
        ne(assessments.status, "superseded"),
      ),
    );
  return row ?? null;
}

/** An assessment with all its parts, or null. */
export async function getAssessmentDetail(
  scope: Scope,
  id: string,
): Promise<AssessmentDetail | null> {
  const assessment = await getAssessment(scope, id);
  if (!assessment) return null;
  const where = <T extends { workspaceId: unknown; assessmentId: unknown }>(t: T) =>
    and(
      eq(t.workspaceId as typeof answerEvaluations.workspaceId, ws(scope)),
      eq(t.assessmentId as typeof answerEvaluations.assessmentId, id),
    );
  const [answers, cvChecks, ratings, checks, scores, reports] = await Promise.all([
    scope.tx
      .select()
      .from(answerEvaluations)
      .where(where(answerEvaluations))
      .orderBy(asc(answerEvaluations.position)),
    scope.tx
      .select()
      .from(cvConsistencyChecks)
      .where(where(cvConsistencyChecks))
      .orderBy(asc(cvConsistencyChecks.position)),
    scope.tx
      .select()
      .from(competencyRatings)
      .where(where(competencyRatings))
      .orderBy(asc(competencyRatings.position)),
    scope.tx
      .select()
      .from(policyChecks)
      .where(where(policyChecks))
      .orderBy(asc(policyChecks.position)),
    scope.tx.select().from(candidateScores).where(where(candidateScores)),
    scope.tx
      .select()
      .from(assessmentReports)
      .where(where(assessmentReports))
      .orderBy(desc(assessmentReports.version)),
  ]);
  return {
    assessment,
    answers,
    cvChecks,
    ratings,
    policyChecks: checks,
    scores: {
      draft: scores.find((s) => s.kind === "draft") ?? null,
      confirmed: scores.find((s) => s.kind === "confirmed") ?? null,
    },
    report: reports[0] ?? null,
    reportVersions: reports.map((r) => ({
      id: r.id,
      version: r.version,
      status: r.status,
      approvedAt: r.approvedAt,
    })),
  };
}

/** Board and interview page state: the current assessment and its report per session. */
export async function listAssessmentStates(
  scope: Scope,
  sessionIds: string[],
): Promise<
  Map<
    string,
    {
      assessmentId: string;
      status: Assessment["status"];
      reportStatus: AssessmentReport["status"] | null;
    }
  >
> {
  const out = new Map<
    string,
    {
      assessmentId: string;
      status: Assessment["status"];
      reportStatus: AssessmentReport["status"] | null;
    }
  >();
  if (!sessionIds.length) return out;
  const rows = await scope.tx
    .selectDistinctOn([assessments.sessionId], {
      sessionId: assessments.sessionId,
      assessmentId: assessments.id,
      status: assessments.status,
      reportStatus: assessmentReports.status,
    })
    .from(assessments)
    .leftJoin(
      assessmentReports,
      and(
        eq(assessmentReports.assessmentId, assessments.id),
        eq(assessmentReports.workspaceId, assessments.workspaceId),
      ),
    )
    .where(
      and(
        eq(assessments.workspaceId, ws(scope)),
        inArray(assessments.sessionId, sessionIds),
        ne(assessments.status, "superseded"),
      ),
    )
    .orderBy(assessments.sessionId, desc(assessmentReports.version));
  for (const r of rows)
    out.set(r.sessionId, {
      assessmentId: r.assessmentId,
      status: r.status,
      reportStatus: r.reportStatus,
    });
  return out;
}

export type ReportRow = {
  assessmentId: string;
  sessionId: string;
  interviewId: string;
  candidateId: string;
  candidateName: string;
  roleId: string;
  roleTitle: string;
  reportStatus: "draft" | "needs_review" | "approved";
  version: number;
  summary: string;
  updatedAt: Date;
  confirmedScore: number | null;
  confirmedCoverage: number | null;
  hasApproved: boolean;
};

/**
 * The Reports screen (spec 03 task 6.3): current assessments of real interviews, newest first,
 * with their latest report version and confirmed score. `viewer` limits them like interviews
 * (assigned interviews; assigned roles); `approvedOnly` for hiring managers (D7).
 */
export async function listReports(
  scope: Scope,
  viewer:
    | { kind: "all" }
    | { kind: "participant"; userId: string }
    | { kind: "roles"; roleIds: string[] },
  opts: { approvedOnly: boolean; limit?: number },
): Promise<ReportRow[]> {
  const filter =
    viewer.kind === "participant"
      ? sql`AND EXISTS (SELECT 1 FROM interview_participants p
               WHERE p.workspace_id = a.workspace_id AND p.interview_id = a.interview_id
                 AND p.user_id = ${viewer.userId})`
      : viewer.kind === "roles"
        ? viewer.roleIds.length
          ? sql`AND ap.job_role_id IN (${sql.join(
              viewer.roleIds.map((id) => sql`${id}::uuid`),
              sql`, `,
            )})`
          : sql`AND false`
        : sql``;
  const res = await scope.tx.execute<{
    assessment_id: string;
    session_id: string;
    interview_id: string;
    candidate_id: string;
    candidate_name: string;
    role_id: string;
    role_title: string;
    report_status: "draft" | "needs_review" | "approved";
    version: number;
    summary: string | null;
    updated_at: Date | string;
    confirmed_score: number | null;
    confirmed_coverage: string | number | null;
    has_approved: boolean;
  }>(sql`
    SELECT a.id AS assessment_id, a.session_id, a.interview_id, c.id AS candidate_id,
           c.full_name AS candidate_name, jr.id AS role_id, jr.title AS role_title,
           r.status AS report_status, r.version, r.sections ->> 'summary' AS summary,
           GREATEST(a.updated_at, r.created_at, COALESCE(r.edited_at, r.created_at),
                    COALESCE(r.approved_at, r.created_at)) AS updated_at,
           cs.score AS confirmed_score, cs.coverage AS confirmed_coverage,
           EXISTS (SELECT 1 FROM assessment_reports x
                   WHERE x.assessment_id = a.id AND x.status = 'approved') AS has_approved
    FROM assessments a
    JOIN applications ap ON ap.workspace_id = a.workspace_id AND ap.id = a.application_id
    JOIN candidates c ON c.workspace_id = a.workspace_id AND c.id = ap.candidate_id
    JOIN job_roles jr ON jr.workspace_id = a.workspace_id AND jr.id = ap.job_role_id
    JOIN LATERAL (
      SELECT status, version, sections, created_at, edited_at, approved_at
      FROM assessment_reports x WHERE x.assessment_id = a.id ORDER BY version DESC LIMIT 1
    ) r ON true
    LEFT JOIN candidate_scores cs
      ON cs.workspace_id = a.workspace_id AND cs.assessment_id = a.id AND cs.kind = 'confirmed'
    WHERE a.workspace_id = ${ws(scope)} AND a.status <> 'superseded' AND a.practice = false
      ${filter}
      ${opts.approvedOnly ? sql`AND EXISTS (SELECT 1 FROM assessment_reports x WHERE x.assessment_id = a.id AND x.status = 'approved')` : sql``}
    ORDER BY updated_at DESC
    LIMIT ${opts.limit ?? 100}`);
  return res.rows.map((r) => ({
    assessmentId: r.assessment_id,
    sessionId: r.session_id,
    interviewId: r.interview_id,
    candidateId: r.candidate_id,
    candidateName: r.candidate_name,
    roleId: r.role_id,
    roleTitle: r.role_title,
    reportStatus: r.report_status,
    version: r.version,
    summary: r.summary ?? "",
    updatedAt: new Date(r.updated_at),
    confirmedScore: r.confirmed_score,
    confirmedCoverage: r.confirmed_coverage === null ? null : Number(r.confirmed_coverage),
    hasApproved: r.has_approved,
  }));
}

/* -------------------------------------------------------------------------------- review */

/** Record that the reviewer opened a rating (FR-611). Idempotent. */
export async function recordRatingOpened(
  scope: Scope,
  assessmentId: string,
  ratingId: string,
): Promise<string[]> {
  const [row] = await scope.tx
    .update(assessments)
    .set({
      openedRatingIds: sql`(SELECT COALESCE(jsonb_agg(DISTINCT v), '[]'::jsonb) FROM jsonb_array_elements_text(${assessments.openedRatingIds} || to_jsonb(${ratingId}::text)) AS v)`,
      updatedAt: new Date(),
    })
    .where(and(eq(assessments.workspaceId, ws(scope)), eq(assessments.id, assessmentId)))
    .returning({ opened: assessments.openedRatingIds });
  return row?.opened ?? [];
}

/** A person's verdict next to the AI's (Req 2.4); `null` goes back to the AI verdict. */
export async function overrideVerdict(
  scope: Scope,
  assessmentId: string,
  answerId: string,
  v: { verdict: AnswerVerdict | null; note: string | null; userId: string },
): Promise<AnswerEvaluation | null> {
  const [row] = await scope.tx
    .update(answerEvaluations)
    .set({
      humanVerdict: v.verdict,
      humanNote: v.verdict === null ? null : v.note,
      reviewedBy: v.userId,
      reviewedAt: new Date(),
    })
    .where(
      and(
        eq(answerEvaluations.workspaceId, ws(scope)),
        eq(answerEvaluations.assessmentId, assessmentId),
        eq(answerEvaluations.id, answerId),
      ),
    )
    .returning();
  return row ?? null;
}

/** Confirm or change a rating (FR-604); the caller checks the reason rule. */
export async function confirmRating(
  scope: Scope,
  assessmentId: string,
  ratingId: string,
  c: { level: RatingLevel; reason: string | null; userId: string },
): Promise<CompetencyRating | null> {
  const [row] = await scope.tx
    .update(competencyRatings)
    .set({
      confirmedLevel: c.level,
      changeReason: c.reason,
      confirmedBy: c.userId,
      confirmedAt: new Date(),
    })
    .where(
      and(
        eq(competencyRatings.workspaceId, ws(scope)),
        eq(competencyRatings.assessmentId, assessmentId),
        eq(competencyRatings.id, ratingId),
      ),
    )
    .returning();
  return row ?? null;
}

/** "Accept all" (FR-611): every unconfirmed rating takes its proposed level. */
export async function acceptAllRatings(
  scope: Scope,
  assessmentId: string,
  userId: string,
): Promise<number> {
  const rows = await scope.tx
    .update(competencyRatings)
    .set({
      confirmedLevel: sql`${competencyRatings.proposedLevel}`,
      changeReason: null,
      confirmedBy: userId,
      confirmedAt: new Date(),
    })
    .where(
      and(
        eq(competencyRatings.workspaceId, ws(scope)),
        eq(competencyRatings.assessmentId, assessmentId),
        isNull(competencyRatings.confirmedLevel),
      ),
    )
    .returning({ id: competencyRatings.id });
  return rows.length;
}

export async function setPolicyCheckResult(
  scope: Scope,
  assessmentId: string,
  checkId: string,
  r: { result: PolicyResult | null; userId: string },
): Promise<PolicyCheck | null> {
  const [row] = await scope.tx
    .update(policyChecks)
    .set({ humanResult: r.result, reviewedBy: r.userId, reviewedAt: new Date() })
    .where(
      and(
        eq(policyChecks.workspaceId, ws(scope)),
        eq(policyChecks.assessmentId, assessmentId),
        eq(policyChecks.id, checkId),
      ),
    )
    .returning();
  return row ?? null;
}

/* -------------------------------------------------------------------------------- scores */

/** Write the draft or confirmed score of an assessment (one row per kind). */
export async function upsertScore(
  scope: Scope,
  assessment: Pick<Assessment, "id" | "applicationId">,
  kind: "draft" | "confirmed",
  v: ScoreValues,
): Promise<CandidateScore> {
  const [row] = await scope.tx
    .insert(candidateScores)
    .values({
      workspaceId: ws(scope),
      assessmentId: assessment.id,
      applicationId: assessment.applicationId,
      kind,
      ...v,
    })
    .onConflictDoUpdate({
      target: [candidateScores.assessmentId, candidateScores.kind],
      set: { ...v, computedAt: new Date() },
    })
    .returning();
  return row!;
}

/**
 * The confirmed score per application (D9): from the most recent non-superseded assessment that
 * has a confirmed score (written once a rating is confirmed). Never a draft score.
 */
export async function confirmedScoresForApplications(
  scope: Scope,
  applicationIds: string[],
): Promise<Map<string, CandidateScore & { assessedAt: Date }>> {
  const out = new Map<string, CandidateScore & { assessedAt: Date }>();
  if (!applicationIds.length) return out;
  const rows = await scope.tx
    .selectDistinctOn([candidateScores.applicationId], {
      score: candidateScores,
      assessedAt: assessments.createdAt,
    })
    .from(candidateScores)
    .innerJoin(
      assessments,
      and(
        eq(assessments.id, candidateScores.assessmentId),
        eq(assessments.workspaceId, candidateScores.workspaceId),
      ),
    )
    .where(
      and(
        eq(candidateScores.workspaceId, ws(scope)),
        eq(candidateScores.kind, "confirmed"),
        inArray(candidateScores.applicationId, applicationIds),
        ne(assessments.status, "superseded"),
      ),
    )
    .orderBy(candidateScores.applicationId, desc(assessments.createdAt));
  for (const r of rows) out.set(r.score.applicationId!, { ...r.score, assessedAt: r.assessedAt });
  return out;
}

/* ------------------------------------------------------------------------------- reports */

/**
 * Edit the current report (D12): a draft is updated in place when `revision` matches; an
 * approved report starts version n+1 as a draft. `null` when the revision is stale.
 */
export async function editReport(
  scope: Scope,
  assessmentId: string,
  e: { revision: number; sections: ReportSections; userId: string },
): Promise<AssessmentReport | null> {
  const [current] = await scope.tx
    .select()
    .from(assessmentReports)
    .where(
      and(
        eq(assessmentReports.workspaceId, ws(scope)),
        eq(assessmentReports.assessmentId, assessmentId),
      ),
    )
    .orderBy(desc(assessmentReports.version))
    .limit(1);
  if (!current || current.revision !== e.revision) return null;
  if (current.status === "approved") {
    const [row] = await scope.tx
      .insert(assessmentReports)
      .values({
        workspaceId: ws(scope),
        assessmentId,
        version: current.version + 1,
        status: "draft",
        aiSections: current.aiSections,
        sections: e.sections,
        critic: current.critic,
        blocked: current.blocked,
        revision: current.revision + 1,
        editedBy: e.userId,
        editedAt: new Date(),
      })
      .returning();
    await scope.tx
      .update(assessments)
      .set({ status: "needs_review", updatedAt: new Date() })
      .where(and(eq(assessments.workspaceId, ws(scope)), eq(assessments.id, assessmentId)));
    return row!;
  }
  const [row] = await scope.tx
    .update(assessmentReports)
    .set({
      sections: e.sections,
      revision: current.revision + 1,
      editedBy: e.userId,
      editedAt: new Date(),
    })
    .where(
      and(
        eq(assessmentReports.workspaceId, ws(scope)),
        eq(assessmentReports.id, current.id),
        eq(assessmentReports.revision, e.revision),
      ),
    )
    .returning();
  return row ?? null;
}

/** Approve the current report version (Req 7.4); `null` when stale or already approved. */
export async function approveReport(
  scope: Scope,
  assessmentId: string,
  a: { revision: number; userId: string },
): Promise<AssessmentReport | null> {
  const [current] = await scope.tx
    .select()
    .from(assessmentReports)
    .where(
      and(
        eq(assessmentReports.workspaceId, ws(scope)),
        eq(assessmentReports.assessmentId, assessmentId),
      ),
    )
    .orderBy(desc(assessmentReports.version))
    .limit(1);
  if (!current || current.status === "approved" || current.revision !== a.revision) return null;
  const [row] = await scope.tx
    .update(assessmentReports)
    .set({
      status: "approved",
      approvedBy: a.userId,
      approvedAt: new Date(),
      revision: current.revision + 1,
    })
    .where(
      and(
        eq(assessmentReports.workspaceId, ws(scope)),
        eq(assessmentReports.id, current.id),
        eq(assessmentReports.revision, a.revision),
      ),
    )
    .returning();
  if (!row) return null;
  await scope.tx
    .update(assessments)
    .set({ status: "approved", updatedAt: new Date() })
    .where(and(eq(assessments.workspaceId, ws(scope)), eq(assessments.id, assessmentId)));
  return row;
}

/* ---------------------------------------------------------------------------- comparison */

export async function getComparison(
  scope: Scope,
  inputHash: string,
): Promise<ComparisonSummary | null> {
  const [row] = await scope.tx
    .select()
    .from(comparisonSummaries)
    .where(
      and(
        eq(comparisonSummaries.workspaceId, ws(scope)),
        eq(comparisonSummaries.inputHash, inputHash),
      ),
    );
  return row ?? null;
}

export async function saveComparison(
  scope: Scope,
  c: {
    roleId: string;
    applicationIds: string[];
    inputHash: string;
    output: unknown;
    workflowRunId: string | null;
    createdBy: string | null;
  },
): Promise<ComparisonSummary> {
  const [row] = await scope.tx
    .insert(comparisonSummaries)
    .values({ workspaceId: ws(scope), ...c })
    .onConflictDoUpdate({
      target: [comparisonSummaries.workspaceId, comparisonSummaries.inputHash],
      set: {
        output: c.output,
        workflowRunId: c.workflowRunId,
        createdBy: c.createdBy,
        createdAt: new Date(),
      },
    })
    .returning();
  return row!;
}
