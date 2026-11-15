import { and, asc, desc, eq, inArray, isNull, lt, max, ne, sql } from "drizzle-orm";
import {
  CarryOverItem,
  CoverageEntry,
  KeyPoint,
  PlanClaim,
  PlanGap,
  PlanGeneration,
  SourceRef,
  type PlanItemOrigin,
  type PlanQuestionKind,
  type PlanTargetType,
} from "@ii/validation";
import { z } from "zod";
import type { Scope } from "../context";
import {
  applications,
  interviewPlanItems,
  interviewPlans,
  interviews,
  type InterviewPlan,
  type InterviewPlanItem,
} from "../schema";

/**
 * Prep plans and their items (spec 05 design "interview_plans", "interview_plan_items"). Plan
 * content is interviewer-only (D3): services call these functions only after
 * `requireInterview(...).canReadPlan`, or from a workflow run with the workspace scope. RLS is
 * workspace isolation only, so a run with `userId = null` reads and writes plans of its workspace.
 * JSON columns are validated with Zod before every write.
 */

const w = (scope: Scope) => eq(interviewPlans.workspaceId, scope.ctx.workspaceId);
const iw = (scope: Scope) => eq(interviewPlanItems.workspaceId, scope.ctx.workspaceId);
const live = isNull(interviewPlanItems.deletedAt);

const CoverageList = z.array(CoverageEntry);
const ClaimList = z.array(PlanClaim);
const GapList = z.array(PlanGap);
const CarryOverList = z.array(CarryOverItem);
const SourceList = z.array(SourceRef).min(1);
const KeyPointList = z.array(KeyPoint).max(4);

export async function insertPlan(
  scope: Scope,
  input: {
    interviewId: string | null;
    applicationId: string;
    questionCount?: number;
    mixTechnicalPct?: number;
  },
): Promise<InterviewPlan> {
  const [row] = await scope.tx
    .insert(interviewPlans)
    .values({
      workspaceId: scope.ctx.workspaceId,
      interviewId: input.interviewId,
      applicationId: input.applicationId,
      ...(input.questionCount !== undefined ? { questionCount: input.questionCount } : {}),
      ...(input.mixTechnicalPct !== undefined ? { mixTechnicalPct: input.mixTechnicalPct } : {}),
    })
    .returning();
  if (!row) throw new Error("insert plan returned no row");
  return row;
}

export async function getPlanForInterview(
  scope: Scope,
  interviewId: string,
  opts: { forUpdate?: boolean } = {},
): Promise<InterviewPlan | null> {
  const q = scope.tx
    .select()
    .from(interviewPlans)
    .where(and(w(scope), eq(interviewPlans.interviewId, interviewId)));
  const [row] = opts.forUpdate ? await q.for("update") : await q;
  return row ?? null;
}

/** The interview's current plan with its live (not deleted) items, in order. */
export async function getCurrentPlan(
  scope: Scope,
  interviewId: string,
  opts: { forUpdate?: boolean } = {},
): Promise<{ plan: InterviewPlan; items: InterviewPlanItem[] } | null> {
  const plan = await getPlanForInterview(scope, interviewId, opts);
  if (!plan) return null;
  return { plan, items: await listPlanItems(scope, plan.id) };
}

/** Items of a plan in order. Deleted items only when asked (the merge rule needs them). */
export async function listPlanItems(
  scope: Scope,
  planId: string,
  opts: { includeDeleted?: boolean } = {},
): Promise<InterviewPlanItem[]> {
  return scope.tx
    .select()
    .from(interviewPlanItems)
    .where(
      and(iw(scope), eq(interviewPlanItems.planId, planId), opts.includeDeleted ? undefined : live),
    )
    .orderBy(asc(interviewPlanItems.position), asc(interviewPlanItems.createdAt));
}

export async function getPlanItem(
  scope: Scope,
  planId: string,
  itemId: string,
): Promise<InterviewPlanItem | null> {
  const [row] = await scope.tx
    .select()
    .from(interviewPlanItems)
    .where(
      and(iw(scope), eq(interviewPlanItems.planId, planId), eq(interviewPlanItems.id, itemId)),
    );
  return row ?? null;
}

export async function countLivePlanItems(scope: Scope, planId: string): Promise<number> {
  const [row] = await scope.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(interviewPlanItems)
    .where(and(iw(scope), eq(interviewPlanItems.planId, planId), live));
  return row?.n ?? 0;
}

/**
 * The revision check (Req 7.5): +1 if the plan is still at `expected`, in the caller's
 * transaction. Returns the new revision, or null when someone else saved first (409
 * `PLAN_STALE`). Without `expected` (workflow persist) it always advances.
 */
export async function advancePlanRevision(
  scope: Scope,
  planId: string,
  expected?: number,
): Promise<number | null> {
  const [row] = await scope.tx
    .update(interviewPlans)
    .set({ revision: sql`${interviewPlans.revision} + 1`, updatedAt: new Date() })
    .where(
      and(
        w(scope),
        eq(interviewPlans.id, planId),
        expected === undefined ? undefined : eq(interviewPlans.revision, expected),
      ),
    )
    .returning({ revision: interviewPlans.revision });
  return row?.revision ?? null;
}

export type PlanContent = {
  coverage?: CoverageEntry[];
  claims?: PlanClaim[];
  gaps?: PlanGap[];
  carryOver?: CarryOverItem[];
  profileId?: string | null;
  questionCount?: number;
  mixTechnicalPct?: number;
  generation?: PlanGeneration | null;
  generatedAt?: Date | null;
};

function validContent(input: PlanContent): PlanContent {
  return {
    ...input,
    ...(input.coverage ? { coverage: CoverageList.parse(input.coverage) } : {}),
    ...(input.claims ? { claims: ClaimList.parse(input.claims) } : {}),
    ...(input.gaps ? { gaps: GapList.parse(input.gaps) } : {}),
    ...(input.carryOver ? { carryOver: CarryOverList.parse(input.carryOver) } : {}),
    ...(input.generation ? { generation: PlanGeneration.parse(input.generation) } : {}),
  };
}

/** Replace generated plan content (workflow persist, or the plan form's count and mix). */
export async function updatePlan(
  scope: Scope,
  planId: string,
  input: PlanContent,
): Promise<InterviewPlan | null> {
  const [row] = await scope.tx
    .update(interviewPlans)
    .set({ ...validContent(input), updatedAt: new Date() })
    .where(and(w(scope), eq(interviewPlans.id, planId)))
    .returning();
  return row ?? null;
}

/**
 * Record (or clear, with `null`) why the `interview.prep.start` job couldn't start a run, as a
 * safe code such as `ai_budget_exceeded` or `ai_busy`.
 */
export async function setPlanStartError(
  scope: Scope,
  planId: string,
  code: string | null,
): Promise<void> {
  await scope.tx
    .update(interviewPlans)
    .set({
      startErrorCode: code,
      startErrorAt: code === null ? null : new Date(),
      updatedAt: new Date(),
    })
    .where(and(w(scope), eq(interviewPlans.id, planId)));
}

/** The coverage-only analysis of an application (`interview_id` null, Req 11.2). */
export async function getAnalysisPlan(
  scope: Scope,
  applicationId: string,
): Promise<InterviewPlan | null> {
  const [row] = await scope.tx
    .select()
    .from(interviewPlans)
    .where(
      and(
        w(scope),
        eq(interviewPlans.applicationId, applicationId),
        isNull(interviewPlans.interviewId),
      ),
    );
  return row ?? null;
}

/** Insert or replace an application's coverage-only analysis; each write bumps the revision. */
export async function upsertAnalysisPlan(
  scope: Scope,
  applicationId: string,
  input: Pick<PlanContent, "coverage" | "claims" | "gaps" | "profileId" | "generation"> & {
    generatedAt: Date;
  },
): Promise<InterviewPlan> {
  const content = validContent(input);
  const values = {
    coverage: content.coverage ?? [],
    claims: content.claims ?? [],
    gaps: content.gaps ?? [],
    profileId: content.profileId ?? null,
    generation: content.generation ?? null,
    generatedAt: input.generatedAt,
  };
  const [row] = await scope.tx
    .insert(interviewPlans)
    .values({ workspaceId: scope.ctx.workspaceId, interviewId: null, applicationId, ...values })
    .onConflictDoUpdate({
      target: interviewPlans.applicationId,
      targetWhere: sql`${interviewPlans.interviewId} IS NULL`,
      set: { ...values, revision: sql`${interviewPlans.revision} + 1`, updatedAt: new Date() },
    })
    .returning();
  if (!row) throw new Error("upsert analysis plan returned no row");
  return row;
}

/* -------------------------------------------------------------------------------- plan items */

export type NewPlanItem = {
  origin: PlanItemOrigin;
  kind: PlanQuestionKind;
  aiQuestion?: string | null;
  aiWhy?: string | null;
  aiKeyPoints?: KeyPoint[] | null;
  question: string;
  why?: string;
  keyPoints?: KeyPoint[];
  targetType: PlanTargetType;
  targetId: string;
  sources: SourceRef[];
  priority?: number;
  /** `normalise(question)` from `@ii/ai/safety`; this package doesn't depend on `@ii/ai`. */
  normalisedText: string;
};

/** Append items after the plan's last position (deleted items keep their positions). */
export async function addPlanItems(
  scope: Scope,
  planId: string,
  items: NewPlanItem[],
): Promise<InterviewPlanItem[]> {
  if (items.length === 0) return [];
  const [last] = await scope.tx
    .select({ p: max(interviewPlanItems.position) })
    .from(interviewPlanItems)
    .where(and(iw(scope), eq(interviewPlanItems.planId, planId)));
  const start = (last?.p ?? -1) + 1;
  return scope.tx
    .insert(interviewPlanItems)
    .values(
      items.map((item, i) => ({
        workspaceId: scope.ctx.workspaceId,
        planId,
        position: start + i,
        origin: item.origin,
        kind: item.kind,
        aiQuestion: item.aiQuestion ?? null,
        aiWhy: item.aiWhy ?? null,
        aiKeyPoints: item.aiKeyPoints ? KeyPointList.parse(item.aiKeyPoints) : null,
        question: item.question,
        why: item.why ?? "",
        keyPoints: KeyPointList.parse(item.keyPoints ?? []),
        targetType: item.targetType,
        targetId: item.targetId,
        sources: SourceList.parse(item.sources),
        priority: item.priority ?? 2,
        normalisedText: item.normalisedText,
      })),
    )
    .returning();
}

export type PlanItemEdit = {
  question?: string;
  why?: string;
  keyPoints?: KeyPoint[];
  kind?: PlanQuestionKind;
  pinned?: boolean;
  normalisedText?: string;
  /** Set by the service when a person changes the question, why or key points (Req 7.2). */
  editedBy?: string;
  editedAt?: Date;
};

/** Change a live item's shown values. `ai_*` columns are never written here (Req 7.2, 7.7). */
export async function updatePlanItem(
  scope: Scope,
  planId: string,
  itemId: string,
  input: PlanItemEdit,
): Promise<InterviewPlanItem | null> {
  const [row] = await scope.tx
    .update(interviewPlanItems)
    .set({
      ...input,
      ...(input.keyPoints ? { keyPoints: KeyPointList.parse(input.keyPoints) } : {}),
    })
    .where(
      and(
        iw(scope),
        eq(interviewPlanItems.planId, planId),
        eq(interviewPlanItems.id, itemId),
        live,
      ),
    )
    .returning();
  return row ?? null;
}

export async function setPlanItemPinned(
  scope: Scope,
  planId: string,
  itemId: string,
  pinned: boolean,
): Promise<InterviewPlanItem | null> {
  return updatePlanItem(scope, planId, itemId, { pinned });
}

/** Soft delete (Req 7.6): the row stays, so "Generate more" won't bring the question back. */
export async function softDeletePlanItem(
  scope: Scope,
  planId: string,
  itemId: string,
): Promise<boolean> {
  const rows = await scope.tx
    .update(interviewPlanItems)
    .set({ deletedAt: new Date() })
    .where(
      and(
        iw(scope),
        eq(interviewPlanItems.planId, planId),
        eq(interviewPlanItems.id, itemId),
        live,
      ),
    )
    .returning({ id: interviewPlanItems.id });
  return rows.length > 0;
}

/**
 * Put the live items in the given order (positions 0..n-1). `itemIds` must be exactly the live
 * item IDs; returns false (and changes nothing) otherwise.
 */
export async function reorderPlanItems(
  scope: Scope,
  planId: string,
  itemIds: string[],
): Promise<boolean> {
  const current = await listPlanItems(scope, planId);
  const ids = new Set(current.map((i) => i.id));
  if (ids.size !== itemIds.length || !itemIds.every((id) => ids.has(id))) return false;
  // Deleted items move after the live ones, so positions stay unique and ordered.
  const deleted = (await listPlanItems(scope, planId, { includeDeleted: true })).filter(
    (i) => i.deletedAt !== null,
  );
  const order = [...itemIds, ...deleted.map((d) => d.id)];
  for (const [position, id] of order.entries()) {
    await scope.tx
      .update(interviewPlanItems)
      .set({ position })
      .where(and(iw(scope), eq(interviewPlanItems.planId, planId), eq(interviewPlanItems.id, id)));
  }
  return true;
}

/* ----------------------------------------------------------------------- lookups and history */

/**
 * The candidate's application IDs and the IDs of plans on them, for deletion (workflow runs are
 * found by `input_ref.applicationId`, Req 12.3).
 */
export async function planRefsForCandidate(
  scope: Scope,
  candidateId: string,
): Promise<{ applicationIds: string[]; planIds: string[] }> {
  const apps = await scope.tx
    .select({ id: applications.id })
    .from(applications)
    .where(
      and(
        eq(applications.workspaceId, scope.ctx.workspaceId),
        eq(applications.candidateId, candidateId),
      ),
    );
  const applicationIds = apps.map((a) => a.id);
  if (applicationIds.length === 0) return { applicationIds, planIds: [] };
  const plans = await scope.tx
    .select({ id: interviewPlans.id })
    .from(interviewPlans)
    .where(and(w(scope), inArray(interviewPlans.applicationId, applicationIds)));
  return { applicationIds, planIds: plans.map((p) => p.id) };
}

export type CarryOverCandidate = { fromInterviewId: string; item: InterviewPlanItem };

/**
 * Carry-over (Req 4.9, A11): the non-deleted items of the latest earlier, non-cancelled interview
 * of the same application, labelled "not marked asked" until spec 06 records asked marks. Spec 06
 * switches this function to drop items marked asked; callers don't change.
 */
export async function carryOverItems(
  scope: Scope,
  applicationId: string,
  beforeInterviewId: string,
): Promise<CarryOverCandidate[]> {
  const [before] = await scope.tx
    .select({ scheduledAt: interviews.scheduledAt })
    .from(interviews)
    .where(
      and(eq(interviews.workspaceId, scope.ctx.workspaceId), eq(interviews.id, beforeInterviewId)),
    );
  if (!before) return [];
  const [earlier] = await scope.tx
    .select({ interviewId: interviews.id, planId: interviewPlans.id })
    .from(interviews)
    .innerJoin(
      interviewPlans,
      and(
        eq(interviewPlans.workspaceId, interviews.workspaceId),
        eq(interviewPlans.interviewId, interviews.id),
      ),
    )
    .where(
      and(
        eq(interviews.workspaceId, scope.ctx.workspaceId),
        eq(interviews.applicationId, applicationId),
        ne(interviews.id, beforeInterviewId),
        ne(interviews.status, "cancelled"),
        lt(interviews.scheduledAt, before.scheduledAt),
      ),
    )
    .orderBy(desc(interviews.scheduledAt), desc(interviews.id))
    .limit(1);
  if (!earlier) return [];
  const items = await listPlanItems(scope, earlier.planId);
  return items.map((item) => ({ fromInterviewId: earlier.interviewId, item }));
}
