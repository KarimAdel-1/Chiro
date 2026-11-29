import "server-only";
import { clarifyClashText, clarifyCvText } from "@ii/ai/assessment";
import {
  acceptAllRatings,
  approveReport,
  confirmedScoresForApplications,
  confirmRating,
  editReport,
  getAssessment,
  getAssessmentDetail,
  getConsent,
  getCurrentAssessment,
  getNoticeVersion,
  getSession,
  getUserSummaries,
  latestWorkflowRunFor,
  listClaims,
  listClashes,
  listCompetencies,
  listReports,
  overrideVerdict,
  recordAudit,
  recordRatingOpened,
  setPolicyCheckResult,
  upsertScore,
  type Assessment,
  type AssessmentDetail,
  type CandidateScore,
  type InterviewSession,
  type Scope,
} from "@ii/database";
import {
  computeScore,
  errors,
  knockOutFlags,
  SCORE_FORMULA_VERSION,
  type AnchorLevel,
  type Role,
} from "@ii/shared";
import type { ReportSections } from "@ii/validation";
import type {
  AssessmentPayload,
  AssessmentState,
  AssessmentView,
  ClarifyView,
  ScoreView,
} from "@/lib/views/assessments";
import { aiEnabled, getWorkflowStarter, mapAiStartError } from "../ai";
import { interviewViewer, requireInterview } from "./interview-access";
import { requireVisibleApplication } from "./applications";

/**
 * The post-interview review (spec 03 Req 2–8, 11, 13, 14; D1, D7–D9, D12). Drafts and people's
 * decisions sit side by side; the confirmed score is recomputed in code on every change. Who sees
 * what: reviewers (assigned interviewers, recruiters, owners, and the person who practised) see
 * drafts; hiring managers see approved reports and confirmed values only.
 */

type Mode = "review" | "read";

/** The session the caller may see, and how (404 otherwise). */
async function requireSessionAccess(
  scope: Scope,
  role: Role,
  sessionId: string,
): Promise<{ session: InterviewSession; mode: Mode }> {
  const session = await getSession(scope, sessionId);
  if (!session) throw errors.notFound("Session");
  if (session.kind === "practice") {
    if (session.startedBy !== scope.ctx.userId) throw errors.notFound("Session");
    return { session, mode: "review" };
  }
  await requireInterview(scope, role, session.interviewId!);
  return { session, mode: role === "hiring_manager" ? "read" : "review" };
}

/** An assessment the caller may change: reviewer of its session, and not superseded. */
async function requireReviewable(
  scope: Scope,
  role: Role,
  assessmentId: string,
  opts: { lockApproved?: boolean } = {},
): Promise<{ assessment: Assessment; detail: AssessmentDetail }> {
  const assessment = await getAssessment(scope, assessmentId);
  if (!assessment) throw errors.notFound("Assessment");
  const { mode } = await requireSessionAccess(scope, role, assessment.sessionId);
  if (mode !== "review") throw errors.forbidden();
  if (assessment.status === "superseded")
    throw errors.conflict("This review was replaced by a newer analysis. Reload to see it.");
  const detail = (await getAssessmentDetail(scope, assessmentId))!;
  // Spec 03 Req 7.4: an approved review is frozen; its ratings, verdicts and checks, and so the
  // confirmed score and the PDF, can't change afterwards.
  if (opts.lockApproved && detail.report?.status === "approved") throw errors.reportApproved();
  return { assessment, detail };
}

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);

function scoreView(s: CandidateScore | null): ScoreView | null {
  if (!s) return null;
  return {
    score: s.score,
    coverage: s.coverage,
    coverageThreshold: s.coverageThreshold,
    breakdown: s.breakdown,
    knockOutFlags: s.knockOutFlags,
    formulaVersion: s.formulaVersion,
    policyVersion: s.policyVersion,
    computedAt: s.computedAt.toISOString(),
  };
}

/** Points to clarify (FR-612): contradicted CV checks and the session's live clashes. */
async function clarifyFor(scope: Scope, d: AssessmentDetail): Promise<ClarifyView[]> {
  const out: ClarifyView[] = d.cvChecks
    .filter((c) => c.result === "contradicted" && c.transcriptQuote)
    .map((c) => ({
      text: clarifyCvText({
        cvQuote: c.cvQuote,
        transcriptQuote: c.transcriptQuote!,
        atMs: c.atMs,
      }),
      atMs: c.atMs,
      segmentIds: c.transcriptSegmentIds,
    }));
  const [claims, clashes] = await Promise.all([
    listClaims(scope, d.assessment.sessionId),
    listClashes(scope, d.assessment.sessionId),
  ]);
  const byId = new Map(claims.map((c) => [c.id, c]));
  for (const x of clashes) {
    const later = byId.get(x.claimId);
    const earlier = x.otherClaimId ? byId.get(x.otherClaimId) : null;
    if (!later?.quote || !earlier?.quote) continue;
    out.push({
      text: clarifyClashText({
        earlierQuote: earlier.quote,
        earlierMs: earlier.atMs,
        laterQuote: later.quote,
        laterMs: later.atMs,
      }),
      atMs: later.atMs,
      segmentIds: [...earlier.segmentIds, ...later.segmentIds].slice(0, 10),
    });
  }
  return out;
}

async function toView(scope: Scope, d: AssessmentDetail, mode: Mode): Promise<AssessmentView> {
  const review = mode === "review";
  const people = await getUserSummaries(scope, [
    ...new Set(
      [
        ...d.answers.map((a) => a.reviewedBy),
        ...d.ratings.map((r) => r.confirmedBy),
        d.report?.editedBy,
        d.report?.approvedBy,
      ].filter((x): x is string => !!x),
    ),
  ]);
  const name = (id: string | null | undefined) =>
    id ? (people.get(id)?.displayName ?? people.get(id)?.email ?? null) : null;
  const anchors = new Map(
    (await listCompetencies(scope, [d.assessment.rubricVersionId])).map((c) => [c.id, c.anchors]),
  );
  const opened = new Set(d.assessment.openedRatingIds);
  // In read mode the report shown is the latest approved version.
  const report = review ? d.report : d.report?.status === "approved" ? d.report : null;
  let consent: AssessmentView["consent"] = null;
  const session = await getSession(scope, d.assessment.sessionId);
  if (session?.consentId) {
    const c = await getConsent(scope, session.consentId);
    const notice = c ? await getNoticeVersion(scope, c.noticeVersionId) : null;
    if (c)
      consent = {
        outcome: c.outcome,
        consentMode: c.consentMode,
        noticeVersion: notice?.version ?? null,
        recordedAt: c.recordedAt.toISOString(),
      };
  }
  return {
    id: d.assessment.id,
    sessionId: d.assessment.sessionId,
    interviewId: d.assessment.interviewId,
    applicationId: d.assessment.applicationId,
    practice: d.assessment.practice,
    status: d.assessment.status,
    mode,
    createdAt: d.assessment.createdAt.toISOString(),
    policyVersion: d.assessment.policyVersion,
    limitations: d.assessment.limitations,
    counts: review ? d.assessment.counts : {},
    answers: d.answers.map((a) => ({
      id: a.id,
      question: a.questionText,
      quote: a.answerQuote,
      atMs: a.atMs,
      answerSegmentIds: a.answerSegmentIds,
      keyPoints: a.keyPoints,
      keyPointSource: a.keyPointSource as AssessmentView["answers"][number]["keyPointSource"],
      ai: review
        ? { verdict: a.verdict, right: a.right, missing: a.missing, confidence: a.confidence }
        : null,
      verdict: a.humanVerdict ?? a.verdict,
      human: a.humanVerdict
        ? {
            verdict: a.humanVerdict,
            note: a.humanNote,
            by: name(a.reviewedBy),
            at: a.reviewedAt!.toISOString(),
          }
        : null,
      failed: a.failed,
      guidance: (a.guidance as AssessmentView["answers"][number]["guidance"]) ?? null,
      interviewerSupplied: a.interviewerSupplied,
    })),
    cvChecks: d.cvChecks.map((c) => ({
      id: c.id,
      factId: c.factId,
      cvQuote: c.cvQuote,
      result: c.result,
      transcriptQuote: c.transcriptQuote,
      atMs: c.atMs,
      transcriptSegmentIds: c.transcriptSegmentIds,
      note: c.note,
    })),
    ratings: d.ratings
      .filter((r) => review || r.confirmedLevel !== null)
      .map((r) => ({
        id: r.id,
        label: r.label,
        target: r.target as "competency" | "language",
        weight: r.weight,
        proposed: review ? r.proposedLevel : null,
        anchorLevel: r.anchorLevel,
        anchorText:
          r.competencyId && r.anchorLevel
            ? (anchors.get(r.competencyId)?.[r.anchorLevel as AnchorLevel] ?? null)
            : null,
        rationale: r.rationale,
        evidence: r.evidence,
        limitations: r.limitations,
        failed: r.failed,
        confirmed: r.confirmedLevel,
        changeReason: r.changeReason,
        confirmedBy: name(r.confirmedBy),
        opened: opened.has(r.id),
      })),
    policyChecks: d.policyChecks.map((p) => ({
      id: p.id,
      criterion: p.criterion as "must_have" | "knock_out",
      label: p.label,
      ai: review ? p.result : null,
      result: p.humanResult ?? p.result,
      human: p.humanResult,
      evidence: p.evidence,
      failed: p.failed,
    })),
    clarify: await clarifyFor(scope, d),
    scores: {
      draft: review ? scoreView(d.scores.draft) : null,
      confirmed: scoreView(d.scores.confirmed),
    },
    report: report
      ? {
          id: report.id,
          version: report.version,
          status: report.status,
          revision: report.revision,
          sections: report.sections,
          aiSections: review ? report.aiSections : null,
          critic: review ? report.critic : null,
          blocked: review ? report.blocked : 0,
          editedBy: name(report.editedBy),
          approvedBy: name(report.approvedBy),
          approvedAt: iso(report.approvedAt),
        }
      : null,
    reportVersions: d.reportVersions.map((v) => ({
      version: v.version,
      status: v.status,
      approvedAt: iso(v.approvedAt),
    })),
    consent,
  };
}

/** The analysis state of a session (Req 11.2) and, when there is one, its review. */
export async function getSessionAssessment(
  scope: Scope,
  role: Role,
  sessionId: string,
): Promise<AssessmentPayload> {
  const { session, mode } = await requireSessionAccess(scope, role, sessionId);
  const [current, run] = await Promise.all([
    getCurrentAssessment(scope, sessionId),
    latestWorkflowRunFor(scope, "assessment.analyse", "sessionId", sessionId),
  ]);
  let state: AssessmentState = current
    ? current.status === "approved"
      ? "approved"
      : "needs_review"
    : "none";
  let errorCode: string | null = null;
  const runIsNewer = run && (!current || run.createdAt > current.createdAt);
  if (runIsNewer && (run.status === "queued" || run.status === "running")) state = run.status;
  else if (runIsNewer && run.status === "failed" && !current) {
    state = "failed";
    errorCode = run.errorCode;
  }
  const canStart =
    mode === "review" &&
    aiEnabled() &&
    session.status === "completed" &&
    state !== "queued" &&
    state !== "running";
  if (!current) return { state, errorCode, canStart, assessment: null };
  const detail = (await getAssessmentDetail(scope, current.id))!;
  if (mode === "read" && detail.report?.status !== "approved")
    return { state, errorCode, canStart: false, assessment: null };
  return { state, errorCode, canStart, assessment: await toView(scope, detail, mode) };
}

const hasDecisions = (d: AssessmentDetail) =>
  d.answers.some((a) => a.humanVerdict !== null) ||
  d.ratings.some((r) => r.confirmedLevel !== null) ||
  d.policyChecks.some((p) => p.humanResult !== null) ||
  (d.report?.editedAt ?? null) !== null ||
  d.reportVersions.some((v) => v.status === "approved");

/** "Run analysis" / "Try again" / re-run (D1, D15). */
export async function startSessionAssessment(
  scope: Scope,
  role: Role,
  sessionId: string,
  body: { discardReview?: boolean },
  requestId: string,
): Promise<AssessmentPayload> {
  const { session, mode } = await requireSessionAccess(scope, role, sessionId);
  if (mode !== "review") throw errors.forbidden();
  if (!aiEnabled()) throw errors.aiNotConfigured();
  if (session.status !== "completed") throw errors.sessionStateInvalid();
  const run = await latestWorkflowRunFor(scope, "assessment.analyse", "sessionId", sessionId);
  if (run && (run.status === "queued" || run.status === "running"))
    throw errors.assessmentRunning();
  const current = await getCurrentAssessment(scope, sessionId);
  if (current && !body.discardReview) {
    const detail = (await getAssessmentDetail(scope, current.id))!;
    if (hasDecisions(detail)) throw errors.assessmentReviewed();
  }
  const interview = session.interviewId
    ? await requireInterview(scope, role, session.interviewId)
    : null;
  let started;
  try {
    started = await getWorkflowStarter().start(
      { workspaceId: scope.ctx.workspaceId, userId: scope.ctx.userId },
      "assessment.analyse",
      { sessionId, applicationId: interview?.interview.applicationId ?? null },
      { idempotencyKey: `assessment:${sessionId}:${requestId}` },
    );
  } catch (err) {
    mapAiStartError(err);
  }
  if (started.created)
    await recordAudit(scope, {
      action: "assessment.requested",
      resourceType: "session",
      resourceId: sessionId,
      metadata: { workflowRunId: started.run.id, rerun: current !== null },
    });
  return getSessionAssessment(scope, role, sessionId);
}

/** Recompute the confirmed score from confirmed levels and confirmed policy checks (Req 6). */
async function refreshConfirmedScore(scope: Scope, assessmentId: string): Promise<void> {
  const d = (await getAssessmentDetail(scope, assessmentId))!;
  if (!d.ratings.some((r) => r.confirmedLevel !== null)) return;
  const threshold = d.scores.draft?.coverageThreshold ?? 0.6;
  const res = computeScore({
    ratings: d.ratings.map((r) => ({
      id: r.competencyId ?? r.languageId!,
      level: r.confirmedLevel,
      weight: r.weight,
    })),
    coverageThreshold: threshold,
  });
  const label = new Map(d.ratings.map((r) => [r.competencyId ?? r.languageId!, r.label]));
  await upsertScore(scope, d.assessment, "confirmed", {
    score: res.score,
    coverage: res.coverage,
    coverageThreshold: threshold,
    breakdown: res.breakdown.map((b) => ({ ...b, label: label.get(b.id) ?? "" })),
    knockOutFlags: knockOutFlags(
      d.policyChecks
        .filter((p) => p.criterion === "knock_out")
        .map((p) => ({ id: p.criterionId, label: p.label, confirmed: p.humanResult })),
    ),
    formulaVersion: SCORE_FORMULA_VERSION,
    policyVersion: d.assessment.policyVersion,
  });
}

const payloadFor = (scope: Scope, role: Role, a: Assessment) =>
  getSessionAssessment(scope, role, a.sessionId);

export async function overrideAnswerVerdict(
  scope: Scope,
  role: Role,
  assessmentId: string,
  answerId: string,
  body: { verdict: Parameters<typeof overrideVerdict>[3]["verdict"]; note?: string },
) {
  const { assessment } = await requireReviewable(scope, role, assessmentId, {
    lockApproved: true,
  });
  const row = await overrideVerdict(scope, assessmentId, answerId, {
    verdict: body.verdict,
    note: body.note?.trim() || null,
    userId: scope.ctx.userId!,
  });
  if (!row) throw errors.notFound("Answer");
  await recordAudit(scope, {
    action: "assessment.verdict_overridden",
    resourceType: "assessment",
    resourceId: assessmentId,
    metadata: { answerId, verdict: body.verdict, aiVerdict: row.verdict },
  });
  return payloadFor(scope, role, assessment);
}

export async function openRating(scope: Scope, role: Role, assessmentId: string, ratingId: string) {
  const { detail } = await requireReviewable(scope, role, assessmentId);
  if (!detail.ratings.some((r) => r.id === ratingId)) throw errors.notFound("Rating");
  return { opened: await recordRatingOpened(scope, assessmentId, ratingId) };
}

export async function confirmAssessmentRating(
  scope: Scope,
  role: Role,
  assessmentId: string,
  ratingId: string,
  body: { level: Parameters<typeof confirmRating>[3]["level"]; reason?: string },
) {
  const { assessment, detail } = await requireReviewable(scope, role, assessmentId, {
    lockApproved: true,
  });
  const rating = detail.ratings.find((r) => r.id === ratingId);
  if (!rating) throw errors.notFound("Rating");
  const changed = body.level !== rating.proposedLevel;
  if (changed && !body.reason?.trim())
    throw errors.validation({
      in: "body",
      issues: [{ path: "reason", message: "Say why you changed the proposed level" }],
    });
  await confirmRating(scope, assessmentId, ratingId, {
    level: body.level,
    reason: changed ? body.reason!.trim() : null,
    userId: scope.ctx.userId!,
  });
  await recordRatingOpened(scope, assessmentId, ratingId);
  await refreshConfirmedScore(scope, assessmentId);
  await recordAudit(scope, {
    action: changed ? "assessment.rating_changed" : "assessment.rating_confirmed",
    resourceType: "assessment",
    resourceId: assessmentId,
    metadata: { ratingId, level: body.level, proposed: rating.proposedLevel },
  });
  return payloadFor(scope, role, assessment);
}

/** FR-611: only after every rating was opened at least once. */
export async function acceptAllAssessmentRatings(scope: Scope, role: Role, assessmentId: string) {
  const { assessment, detail } = await requireReviewable(scope, role, assessmentId, {
    lockApproved: true,
  });
  const opened = new Set(assessment.openedRatingIds);
  if (detail.ratings.some((r) => !opened.has(r.id))) throw errors.ratingsNotOpened();
  const n = await acceptAllRatings(scope, assessmentId, scope.ctx.userId!);
  await refreshConfirmedScore(scope, assessmentId);
  await recordAudit(scope, {
    action: "assessment.ratings_accepted",
    resourceType: "assessment",
    resourceId: assessmentId,
    metadata: { count: n },
  });
  return payloadFor(scope, role, assessment);
}

export async function reviewPolicyCheck(
  scope: Scope,
  role: Role,
  assessmentId: string,
  checkId: string,
  body: { result: Parameters<typeof setPolicyCheckResult>[3]["result"] },
) {
  const { assessment } = await requireReviewable(scope, role, assessmentId, {
    lockApproved: true,
  });
  const row = await setPolicyCheckResult(scope, assessmentId, checkId, {
    result: body.result,
    userId: scope.ctx.userId!,
  });
  if (!row) throw errors.notFound("Policy check");
  await refreshConfirmedScore(scope, assessmentId);
  await recordAudit(scope, {
    action: "assessment.policy_check_reviewed",
    resourceType: "assessment",
    resourceId: assessmentId,
    metadata: { checkId, criterion: row.criterion, result: body.result },
  });
  return payloadFor(scope, role, assessment);
}

export async function editAssessmentReport(
  scope: Scope,
  role: Role,
  assessmentId: string,
  body: { sections: ReportSections; revision: number },
) {
  const { assessment } = await requireReviewable(scope, role, assessmentId);
  const row = await editReport(scope, assessmentId, {
    revision: body.revision,
    sections: body.sections,
    userId: scope.ctx.userId!,
  });
  if (!row) throw errors.reportStale();
  await recordAudit(scope, {
    action: "assessment.report_edited",
    resourceType: "assessment",
    resourceId: assessmentId,
    metadata: { version: row.version },
  });
  return payloadFor(scope, role, assessment);
}

/** Req 7.4: needs every rating confirmed; the approved version is frozen. */
export async function approveAssessmentReport(
  scope: Scope,
  role: Role,
  assessmentId: string,
  body: { revision: number },
) {
  const { assessment, detail } = await requireReviewable(scope, role, assessmentId);
  if (detail.ratings.some((r) => r.confirmedLevel === null)) throw errors.ratingsUnconfirmed();
  if (detail.report?.status === "approved") throw errors.reportApproved();
  const row = await approveReport(scope, assessmentId, {
    revision: body.revision,
    userId: scope.ctx.userId!,
  });
  if (!row) throw errors.reportStale();
  await refreshConfirmedScore(scope, assessmentId);
  await recordAudit(scope, {
    action: "report.approved",
    resourceType: "assessment",
    resourceId: assessmentId,
    metadata: { version: row.version, sessionId: assessment.sessionId },
  });
  return payloadFor(scope, role, assessment);
}

export type ReportListItem = {
  assessmentId: string;
  interviewId: string;
  candidateName: string;
  roleTitle: string;
  status: "draft" | "needs_review" | "approved";
  version: number;
  summary: string;
  updatedAt: string;
  confirmedScore: number | null;
};

/** The Reports screen (task 6.3): reviewers see drafts; hiring managers approved ones (D7). */
export async function listReportItems(scope: Scope, role: Role): Promise<ReportListItem[]> {
  const viewer = await interviewViewer(scope, role);
  const readOnly = role === "hiring_manager";
  const rows = await listReports(scope, viewer, { approvedOnly: readOnly });
  return rows.map((r) => ({
    assessmentId: r.assessmentId,
    interviewId: r.interviewId,
    candidateName: r.candidateName,
    roleTitle: r.roleTitle,
    // Hiring managers see the approved version even while a newer draft exists.
    status: readOnly ? "approved" : r.reportStatus,
    version: r.version,
    summary: readOnly && r.reportStatus !== "approved" ? "" : r.summary,
    updatedAt: r.updatedAt.toISOString(),
    confirmedScore: r.confirmedScore,
  }));
}

/** The confirmed score of an application (D9); never a draft. */
export async function getApplicationScore(scope: Scope, role: Role, applicationId: string) {
  await requireVisibleApplication(scope, role, applicationId);
  const s = (await confirmedScoresForApplications(scope, [applicationId])).get(applicationId);
  return {
    score: s
      ? { ...scoreView(s)!, assessedAt: s.assessedAt.toISOString(), assessmentId: s.assessmentId }
      : null,
  };
}
