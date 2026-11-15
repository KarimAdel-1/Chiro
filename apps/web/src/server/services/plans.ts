import "server-only";
import { checkBlocklist, normalise } from "@ii/ai/safety";
import { buildTemplateQuestions, mergePlanItems } from "@ii/ai/prep";
import {
  addPlanItems,
  advancePlanRevision,
  carryOverItems,
  countLivePlanItems,
  getAnalysisPlan,
  getApplication,
  listRequirements,
  getPlanForInterview,
  getPlanItem,
  getProfile,
  latestProfile,
  latestWorkflowRunFor,
  listInterviews,
  listPlanItems,
  recordAudit,
  reorderPlanItems,
  softDeletePlanItem,
  updatePlan,
  updatePlanItem,
  type Interview,
  type InterviewPlan,
  type InterviewPlanItem,
  type PlanItemEdit,
  type Scope,
  type WorkflowRun,
} from "@ii/database";
import {
  errors,
  GENERATE_MORE_DEFAULT,
  isLimitedToAssignedInterviews,
  isLimitedToAssignedRoles,
  PLAN_QUESTION_LIMIT,
  type Role,
} from "@ii/shared";
import {
  CandidateProfileData,
  CoverageEntry,
  type AddPlanItem,
  type AddPlanTemplates,
  type EditPlanItem,
  type GeneratePlan,
  type KeyPoint,
  type PlanItemView,
  type PlanView,
  type PrepStatusView,
  type ReorderPlan,
  type SourceRef,
} from "@ii/validation";
import { z } from "zod";
import type { CarryOverView, CvAnalysisView, PlanPayloadView } from "@/lib/views/interviews";
import { aiEnabled, getWorkflowStarter, mapAiStartError } from "../ai";
import { requireVisibleApplication } from "./applications";
import { interviewViewer, requireInterview } from "./interview-access";
import { loadInterviewContext, type LoadedContext } from "./interviews";
import { analysisStatusFor, toPrepView } from "./prep-status";

/**
 * Prep plans (spec 05 Req 3, 4, 7, 8, 9, 11): read, edit by hand, add template questions, and
 * start the prep workflows. Plan content is interviewer-only (D3): every function checks the
 * interview (404 when it isn't visible) and the plan reader rule before touching content.
 *
 * - AI and human values stay apart: people write only the shown fields, `edited_by/at` mark an
 *   edit, and `ai_*` columns are never written here (Req 7.2, 7.7).
 * - Human text passes the deterministic blocklist (`question` context); the classifier isn't
 *   called on this path (Req 6.6). A refusal never echoes the text or names a category.
 * - Every write checks the plan's revision (409 `PLAN_STALE` with the current plan, Req 7.5).
 * - Audit metadata holds IDs and counts only, never question text (Req 7.4, 12.4).
 * - Starting a run only starts it (ADR-004): the worker does the model work.
 */

/* ------------------------------------------------------------------------------ views */

function toItemView(i: InterviewPlanItem): PlanItemView {
  return {
    id: i.id,
    position: i.position,
    origin: i.origin,
    kind: i.kind,
    question: i.question,
    why: i.why,
    keyPoints: i.keyPoints,
    targetType: i.targetType,
    targetId: i.targetId,
    sources: i.sources,
    priority: i.priority,
    pinned: i.pinned,
    editedBy: i.editedBy,
    editedAt: i.editedAt?.toISOString() ?? null,
    createdAt: i.createdAt.toISOString(),
  };
}

function toPlanView(p: InterviewPlan): PlanView {
  return {
    id: p.id,
    interviewId: p.interviewId,
    applicationId: p.applicationId,
    revision: p.revision,
    questionCount: p.questionCount,
    mixTechnicalPct: p.mixTechnicalPct,
    profileId: p.profileId,
    coverage: p.coverage,
    claims: p.claims,
    gaps: p.gaps,
    carryOver: p.carryOver,
    generation: p.generation ?? null,
    generatedAt: p.generatedAt?.toISOString() ?? null,
  };
}

async function latestPrepRun(scope: Scope, interviewId: string): Promise<WorkflowRun | null> {
  return latestWorkflowRunFor(scope, "interview.prep", "interviewId", interviewId);
}

/** Carry-over items with the earlier question's current text (Req 4.9). */
async function carryOverViews(
  scope: Scope,
  interview: Interview,
  plan: InterviewPlan,
): Promise<CarryOverView[]> {
  if (plan.carryOver.length === 0) return [];
  const earlier = new Map(
    (await carryOverItems(scope, interview.applicationId, interview.id)).map((c) => [c.item.id, c]),
  );
  return plan.carryOver.flatMap((c) => {
    const e = earlier.get(c.planItemId);
    return e
      ? [
          {
            planItemId: c.planItemId,
            fromInterviewId: e.fromInterviewId,
            question: e.item.question,
            kind: e.item.kind,
          },
        ]
      : [];
  });
}

async function payloadFor(scope: Scope, interview: Interview): Promise<PlanPayloadView> {
  const plan = await getPlanForInterview(scope, interview.id);
  if (!plan) throw errors.notFound("Plan");
  const items = await listPlanItems(scope, plan.id);
  return {
    planVisible: true,
    plan: toPlanView(plan),
    items: items.map(toItemView),
    carryOver: await carryOverViews(scope, interview, plan),
    prepStatus: toPrepView(plan, items.length, await latestPrepRun(scope, interview.id)),
  };
}

/** `GET …/plan`: the plan for plan readers; `{ planVisible: false }` for hiring managers (D3). */
export async function getPlan(
  scope: Scope,
  role: Role,
  interviewId: string,
): Promise<PlanPayloadView> {
  const { interview, canReadPlan } = await requireInterview(scope, role, interviewId);
  if (!canReadPlan) return { planVisible: false };
  return payloadFor(scope, interview);
}

/* ------------------------------------------------------------------------------ writes */

type Editing = { interview: Interview; plan: InterviewPlan; context: LoadedContext };

/**
 * Load an interview whose plan the caller may change, with its plan row locked for the rest of
 * the transaction, and check the revision the client saw.
 */
async function startEdit(
  scope: Scope,
  role: Role,
  interviewId: string,
  revision: number,
): Promise<Editing> {
  const { interview, canReadPlan } = await requireInterview(scope, role, interviewId);
  if (!canReadPlan) throw errors.notFound("Interview");
  if (interview.status === "cancelled") throw errors.interviewCancelled();
  const plan = await getPlanForInterview(scope, interviewId, { forUpdate: true });
  if (!plan) throw errors.notFound("Plan");
  if (plan.revision !== revision) {
    throw errors.planStale({ current: await payloadFor(scope, interview) });
  }
  return { interview, plan, context: await loadInterviewContext(scope, interview) };
}

async function finishEdit(scope: Scope, e: Editing, expected: number): Promise<number> {
  const next = await advancePlanRevision(scope, e.plan.id, expected);
  if (next === null) throw errors.planStale({ current: await payloadFor(scope, e.interview) });
  return next;
}

function assertAllowed(texts: (string | undefined)[]): void {
  for (const t of texts) {
    if (t && checkBlocklist(t, "question").blocked) throw errors.blockedContent();
  }
}

function fieldError(path: string, message: string): never {
  throw errors.validation({ in: "body", issues: [{ path, message }] });
}

/** A person's key points may cite this interview's requirements and competencies (anchors). */
function checkKeyPoints(points: KeyPoint[], ctx: LoadedContext): void {
  const requirements = new Set(ctx.requirements.map((r) => r.id));
  const competencies = new Map(ctx.competencies.map((c) => [c.id, c]));
  points.forEach((p, i) =>
    p.sources.forEach((s, j) => {
      const ok =
        (s.kind === "requirement" && requirements.has(s.requirementId)) ||
        (s.kind === "competency" &&
          competencies.has(s.competencyId) &&
          (s.anchorLevel === undefined ||
            Boolean(competencies.get(s.competencyId)!.anchors[s.anchorLevel]?.trim())));
      if (!ok) {
        fieldError(
          `keyPoints.${i}.sources.${j}`,
          "Cite one of this interview's requirements or competencies",
        );
      }
    }),
  );
}

function targetSource(
  ctx: LoadedContext,
  targetType: AddPlanItem["targetType"],
  targetId: string,
): SourceRef {
  if (targetType === "requirement") {
    if (!ctx.requirements.some((r) => r.id === targetId)) throw errors.notFound("Requirement");
    return { kind: "requirement", requirementId: targetId };
  }
  if (!ctx.competencies.some((c) => c.id === targetId)) throw errors.notFound("Competency");
  return { kind: "competency", competencyId: targetId };
}

/** Add a question by hand (Req 7.1): labelled "Human", cited to its target. */
export async function addPlanItem(
  scope: Scope,
  role: Role,
  interviewId: string,
  input: AddPlanItem,
): Promise<{ item: PlanItemView; revision: number }> {
  const e = await startEdit(scope, role, interviewId, input.revision);
  assertAllowed([input.question, ...(input.keyPoints ?? []).map((k) => k.text)]);
  const source = targetSource(e.context, input.targetType, input.targetId);
  if (input.keyPoints) checkKeyPoints(input.keyPoints, e.context);
  if ((await countLivePlanItems(scope, e.plan.id)) >= PLAN_QUESTION_LIMIT) {
    throw errors.planLimitReached();
  }
  const [item] = await addPlanItems(scope, e.plan.id, [
    {
      origin: "human",
      kind: input.kind,
      question: input.question,
      keyPoints: input.keyPoints ?? [],
      targetType: input.targetType,
      targetId: input.targetId,
      sources: [source],
      normalisedText: normalise(input.question),
    },
  ]);
  const revision = await finishEdit(scope, e, input.revision);
  await recordAudit(scope, {
    action: "plan.edited",
    resourceType: "interview_plan",
    resourceId: e.plan.id,
    metadata: { interviewId, itemIds: [item!.id], added: 1, edited: 0, deleted: 0, pinned: 0 },
  });
  return { item: toItemView(item!), revision };
}

/** Edit, pin or unpin, or change the kind of a live item (Req 7.1–7.3, 9.4). */
export async function editPlanItem(
  scope: Scope,
  role: Role,
  interviewId: string,
  itemId: string,
  input: EditPlanItem,
): Promise<{ item: PlanItemView; revision: number }> {
  const e = await startEdit(scope, role, interviewId, input.revision);
  const current = await getPlanItem(scope, e.plan.id, itemId);
  if (!current || current.deletedAt) throw errors.notFound("Question");
  assertAllowed([input.question, input.why, ...(input.keyPoints ?? []).map((k) => k.text)]);
  if (input.keyPoints) checkKeyPoints(input.keyPoints, e.context);
  const userId = scope.ctx.userId;
  if (!userId) throw errors.unauthenticated();
  const textEdit =
    input.question !== undefined || input.why !== undefined || input.keyPoints !== undefined;
  const edit: PlanItemEdit = {
    ...(input.question !== undefined
      ? { question: input.question, normalisedText: normalise(input.question) }
      : {}),
    ...(input.why !== undefined ? { why: input.why } : {}),
    ...(input.keyPoints !== undefined ? { keyPoints: input.keyPoints } : {}),
    ...(input.kind !== undefined ? { kind: input.kind } : {}),
    ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
    ...(textEdit ? { editedBy: userId, editedAt: new Date() } : {}),
  };
  const item = await updatePlanItem(scope, e.plan.id, itemId, edit);
  if (!item) throw errors.notFound("Question");
  const revision = await finishEdit(scope, e, input.revision);
  await recordAudit(scope, {
    action: "plan.edited",
    resourceType: "interview_plan",
    resourceId: e.plan.id,
    metadata: {
      interviewId,
      itemIds: [itemId],
      added: 0,
      edited: textEdit ? 1 : 0,
      deleted: 0,
      pinned: input.pinned === undefined ? 0 : 1,
      kindChanged: input.kind === undefined ? 0 : 1,
    },
  });
  return { item: toItemView(item), revision };
}

/** Soft delete (Req 7.6): the row stays so "Generate more" won't bring it back. */
export async function deletePlanItem(
  scope: Scope,
  role: Role,
  interviewId: string,
  itemId: string,
  expected: number,
): Promise<{ revision: number }> {
  const e = await startEdit(scope, role, interviewId, expected);
  if (!(await softDeletePlanItem(scope, e.plan.id, itemId))) throw errors.notFound("Question");
  const revision = await finishEdit(scope, e, expected);
  await recordAudit(scope, {
    action: "plan.edited",
    resourceType: "interview_plan",
    resourceId: e.plan.id,
    metadata: { interviewId, itemIds: [itemId], added: 0, edited: 0, deleted: 1, pinned: 0 },
  });
  return { revision };
}

/** Reorder by keyboard or drag (Req 7.1): exactly the live item IDs in the new order. */
export async function reorderPlan(
  scope: Scope,
  role: Role,
  interviewId: string,
  input: ReorderPlan,
): Promise<{ revision: number }> {
  const e = await startEdit(scope, role, interviewId, input.revision);
  if (!(await reorderPlanItems(scope, e.plan.id, input.itemIds))) {
    fieldError("itemIds", "Send every question of the plan exactly once");
  }
  const revision = await finishEdit(scope, e, input.revision);
  await recordAudit(scope, {
    action: "plan.edited",
    resourceType: "interview_plan",
    resourceId: e.plan.id,
    metadata: { interviewId, reordered: input.itemIds.length, added: 0, edited: 0, deleted: 0 },
  });
  return { revision };
}

const CoverageList = z.array(CoverageEntry);

/**
 * "Add template questions" (Req 8.5, design "Templates"): code-built questions with fixed wording
 * from stored text, one per uncovered must-have and one per stored profile claim with a CV span,
 * each through `checkBlocklist(text, "report")`, merged in `more` mode so nothing repeats (deleted
 * items included). Works with AI off. The claims come from the profile the plan read, or the
 * candidate's latest profile when the plan read none yet; the plan then records that profile, so
 * the CV source chips of the new questions open its text (`GET …/cv`).
 */
export async function addTemplateQuestions(
  scope: Scope,
  role: Role,
  interviewId: string,
  input: AddPlanTemplates,
): Promise<{ items: PlanItemView[]; revision: number }> {
  const e = await startEdit(scope, role, interviewId, input.revision);
  const existing = await listPlanItems(scope, e.plan.id, { includeDeleted: true });
  if (existing.filter((i) => i.deletedAt === null).length >= PLAN_QUESTION_LIMIT) {
    throw errors.planLimitReached();
  }
  const profile = e.plan.profileId
    ? await getProfile(scope, e.plan.profileId)
    : await latestProfile(scope, e.context.application.candidateId);
  const data = profile ? CandidateProfileData.safeParse(profile.data) : null;
  const coverage = CoverageList.safeParse(e.plan.coverage);
  const built = buildTemplateQuestions({
    requirements: e.context.requirements.map((r) => ({
      id: r.id,
      text: r.text,
      priority: r.priority,
    })),
    coverage: coverage.success ? coverage.data : [],
    claims: data?.success ? data.data.claims : [],
    competencies: e.context.competencies.map((c) => ({ id: c.id, name: c.name })),
  });
  const merged = mergePlanItems(existing, built.questions, {
    // Templates fill targets nobody has asked about yet; never stack them on a covered one.
    maxPerTarget: 1,
    mode: "more",
    questionCount: PLAN_QUESTION_LIMIT,
  });
  const added = await addPlanItems(
    scope,
    e.plan.id,
    merged.add.map((q) => ({
      origin: "template" as const,
      kind: q.kind,
      question: q.question,
      why: q.why,
      keyPoints: q.keyPoints,
      targetType: q.targetType,
      targetId: q.targetId,
      sources: q.sources,
      priority: q.priority,
      normalisedText: q.normalisedText,
    })),
  );
  if (added.length === 0) return { items: [], revision: e.plan.revision };
  const citesCv = added.some((i) => i.sources.some((s) => s.kind === "cv"));
  if (profile && citesCv && e.plan.profileId === null) {
    await updatePlan(scope, e.plan.id, { profileId: profile.id });
  }
  const revision = await finishEdit(scope, e, input.revision);
  await recordAudit(scope, {
    action: "plan.edited",
    resourceType: "interview_plan",
    resourceId: e.plan.id,
    metadata: {
      interviewId,
      itemIds: added.map((i) => i.id),
      added: added.length,
      templates: added.length,
      blocked: built.blocked,
      repeats: merged.duplicates,
      edited: 0,
      deleted: 0,
    },
  });
  return { items: added.map(toItemView), revision };
}

/* ------------------------------------------------------------------------------ AI starts */

const busy = (run: WorkflowRun | null) =>
  run?.status === "queued" || run?.status === "running" || run?.status === "awaiting_human";

/**
 * "Generate plan", "Generate more" and "Regenerate plan" (Req 4.1, 4.7, 8.2, 8.3, 13.1): start the
 * `interview.prep` workflow through `@ii/ai/start`. Visibility comes first, so another workspace's
 * or an unassigned interview reads as 404 whether or not AI is on. Mode, count and mix travel in
 * the run input (the worker's `persist` stores them); nothing the run depends on is written here.
 * The request ID makes each click a new run, so a failed run never blocks a retry.
 */
export async function generatePlan(
  scope: Scope,
  role: Role,
  interviewId: string,
  input: GeneratePlan,
  requestId: string,
): Promise<{ prepStatus: PrepStatusView; runId: string; created: boolean }> {
  const userId = scope.ctx.userId;
  if (!userId) throw errors.unauthenticated();
  const { interview, canReadPlan } = await requireInterview(scope, role, interviewId);
  if (!canReadPlan) throw errors.notFound("Interview");
  if (!aiEnabled()) throw errors.aiNotConfigured();
  if (interview.status === "cancelled") throw errors.interviewCancelled();
  const plan = await getPlanForInterview(scope, interviewId);
  if (!plan) throw errors.notFound("Plan");
  if (busy(await latestPrepRun(scope, interviewId))) throw errors.planBusy();
  const live = await countLivePlanItems(scope, plan.id);
  let questionCount: number;
  if (input.mode === "more") {
    questionCount = live + (input.add ?? GENERATE_MORE_DEFAULT);
    if (questionCount > PLAN_QUESTION_LIMIT) throw errors.planLimitReached();
  } else {
    questionCount = input.questionCount ?? plan.questionCount;
  }
  let started: { run: WorkflowRun; created: boolean };
  try {
    started = await getWorkflowStarter().start(
      { workspaceId: scope.ctx.workspaceId, userId },
      "interview.prep",
      {
        interviewId,
        applicationId: interview.applicationId,
        mode: input.mode,
        questionCount,
        mixTechnicalPct: input.mixTechnicalPct ?? plan.mixTechnicalPct,
      },
      { idempotencyKey: `interview.prep:${interviewId}:${requestId}` },
    );
  } catch (err) {
    mapAiStartError(err);
  }
  if (started.created) {
    await recordAudit(scope, {
      action: "plan.generation_requested",
      resourceType: "interview_plan",
      resourceId: plan.id,
      metadata: { interviewId, mode: input.mode, questionCount, workflowRunId: started.run.id },
    });
  }
  return {
    prepStatus: toPrepView(plan, live, started.run),
    runId: started.run.id,
    created: started.created,
  };
}

/**
 * Who may read an application's coverage (design "Visibility"): owners and recruiters, and
 * interviewers assigned to a non-cancelled interview of it. Hiring managers see that it exists
 * (on their roles) but not its content (D3). Everyone else gets 404.
 */
async function analysisAccess(
  scope: Scope,
  role: Role,
  applicationId: string,
): Promise<"content" | "hidden"> {
  if (isLimitedToAssignedInterviews(role)) {
    const rows = await listInterviews(scope, await interviewViewer(scope, role), {
      applicationIds: [applicationId],
      limit: 1,
    });
    if (rows.length === 0) throw errors.notFound("Application");
    return "content";
  }
  await requireVisibleApplication(scope, role, applicationId);
  return isLimitedToAssignedRoles(role) ? "hidden" : "content";
}

/** `GET …/applications/[id]/cv-analysis` (Req 11.1): coverage of the latest plan or analysis. */
export async function getCvAnalysis(
  scope: Scope,
  role: Role,
  applicationId: string,
): Promise<CvAnalysisView> {
  if ((await analysisAccess(scope, role, applicationId)) === "hidden") return { visible: false };
  const analysis = await getAnalysisPlan(scope, applicationId);
  let latest: InterviewPlan | null = analysis?.generatedAt ? analysis : null;
  const interviews = await listInterviews(
    scope,
    { kind: "all" },
    { applicationIds: [applicationId], includeCancelled: true, limit: 200 },
  );
  for (const i of interviews) {
    const p = await getPlanForInterview(scope, i.id);
    if (p?.generatedAt && (!latest || p.generatedAt > latest.generatedAt!)) latest = p;
  }
  const application = await getApplication(scope, applicationId);
  const requirements = application ? await listRequirements(scope, application.jobRoleId) : [];
  return {
    visible: true,
    requirements: requirements.map((r) => ({ id: r.id, text: r.text, priority: r.priority })),
    coverage: latest?.coverage ?? [],
    origin: latest?.generation?.origin ?? (latest ? "ai" : null),
    generatedAt: latest?.generatedAt?.toISOString() ?? null,
    prepStatus: await analysisStatusFor(scope, applicationId, analysis),
  };
}

/** "Analyse CV against this role" (Req 11.2): start `interview.cv_analysis`. */
export async function requestCvAnalysis(
  scope: Scope,
  role: Role,
  applicationId: string,
  requestId: string,
): Promise<{ prepStatus: PrepStatusView; runId: string; created: boolean }> {
  const userId = scope.ctx.userId;
  if (!userId) throw errors.unauthenticated();
  const application = await requireVisibleApplication(scope, role, applicationId);
  if (!aiEnabled()) throw errors.aiNotConfigured();
  if (!(await latestProfile(scope, application.candidateId))) throw errors.noProfile();
  const run = await latestWorkflowRunFor(
    scope,
    "interview.cv_analysis",
    "applicationId",
    applicationId,
  );
  if (busy(run)) throw errors.planBusy();
  let started: { run: WorkflowRun; created: boolean };
  try {
    started = await getWorkflowStarter().start(
      { workspaceId: scope.ctx.workspaceId, userId },
      "interview.cv_analysis",
      { applicationId },
      { idempotencyKey: `interview.cv_analysis:${applicationId}:${requestId}` },
    );
  } catch (err) {
    mapAiStartError(err);
  }
  if (started.created) {
    await recordAudit(scope, {
      action: "cv_analysis.requested",
      resourceType: "application",
      resourceId: applicationId,
      metadata: { workflowRunId: started.run.id },
    });
  }
  const analysis = await getAnalysisPlan(scope, applicationId);
  return {
    prepStatus: toPrepView(analysis, 0, started.run),
    runId: started.run.id,
    created: started.created,
  };
}
