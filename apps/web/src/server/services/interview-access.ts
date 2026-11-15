import "server-only";
import { getInterview, type Interview, type InterviewViewer, type Scope } from "@ii/database";
import {
  errors,
  isLimitedToAssignedInterviews,
  isLimitedToAssignedRoles,
  type Role,
} from "@ii/shared";
import { visibleRoleIds } from "./visibility";

/**
 * Who may see which interview, and its plan (spec 05 D2, D3, Req 1.3, 1.6, 3.1). The one place
 * that turns a member's role into an `InterviewViewer`; every interview and plan service uses it,
 * and the repositories filter in SQL with it. Rows outside it read as not found (404).
 */

/** Owners and recruiters: all. Interviewers: their own. Hiring managers: their roles'. */
export async function interviewViewer(scope: Scope, role: Role): Promise<InterviewViewer> {
  if (isLimitedToAssignedInterviews(role)) {
    const userId = scope.ctx.userId;
    if (!userId) throw errors.unauthenticated();
    return { kind: "participant", userId };
  }
  if (isLimitedToAssignedRoles(role)) {
    return { kind: "roles", roleIds: (await visibleRoleIds(scope, role)) ?? [] };
  }
  return { kind: "all" };
}

/**
 * Plan content is interviewer-only (D3): owners, recruiters and assigned interviewers. A hiring
 * manager never reads it, even with a stale participant row (D2). Interviewers only reach this
 * through the participant filter, so being here means they are assigned.
 */
export function canReadPlanAs(role: Role): boolean {
  return !isLimitedToAssignedRoles(role);
}

/** Load an interview the caller may see, or throw NOT_FOUND. */
export async function requireInterview(
  scope: Scope,
  role: Role,
  interviewId: string,
  opts: { forUpdate?: boolean } = {},
): Promise<{ interview: Interview; canReadPlan: boolean }> {
  const viewer = await interviewViewer(scope, role);
  const interview = await getInterview(scope, interviewId, viewer, opts);
  if (!interview) throw errors.notFound("Interview");
  return { interview, canReadPlan: canReadPlanAs(role) };
}

/** Plan routes: 404 when the interview isn't visible; `null` when the plan isn't readable. */
export async function requirePlanReader(
  scope: Scope,
  role: Role,
  interviewId: string,
  opts: { forUpdate?: boolean } = {},
): Promise<Interview | null> {
  const { interview, canReadPlan } = await requireInterview(scope, role, interviewId, opts);
  return canReadPlan ? interview : null;
}
