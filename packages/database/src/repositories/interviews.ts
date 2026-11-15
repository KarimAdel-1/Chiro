import { and, asc, eq, gt, gte, inArray, lt, or, sql, type SQL } from "drizzle-orm";
import { errors } from "@ii/shared";
import type { Scope } from "../context";
import { pgErrorCode } from "../pg-errors";
import {
  applications,
  interviewParticipants,
  interviews,
  users,
  type Interview,
  type InterviewParticipant,
} from "../schema";

/**
 * Interviews and their assigned interviewers (spec 05 design "Data model"). Every query filters
 * on the scope's workspace as well as RLS. Reads take an `InterviewViewer`, so the services decide
 * who sees which rows and the SQL enforces it (D2, D3, Req 1.3).
 */

/** Who is looking: everyone's interviews, a participant's own, or interviews on visible roles. */
export type InterviewViewer =
  | { kind: "all" } // owner, recruiter, worker runs
  | { kind: "participant"; userId: string } // isLimitedToAssignedInterviews(role)
  | { kind: "roles"; roleIds: string[] }; // isLimitedToAssignedRoles(role), from visibleRoleIds

const w = (scope: Scope) => eq(interviews.workspaceId, scope.ctx.workspaceId);

/** SQL filter for a viewer. An interview without participants is in no participant's list. */
function visibleTo(scope: Scope, viewer: InterviewViewer): SQL | undefined {
  switch (viewer.kind) {
    case "all":
      return undefined;
    case "participant":
      return sql`EXISTS (SELECT 1 FROM ${interviewParticipants} p
        WHERE p.workspace_id = ${scope.ctx.workspaceId} AND p.interview_id = ${interviews.id}
        AND p.user_id = ${viewer.userId}::uuid)`;
    case "roles":
      if (viewer.roleIds.length === 0) return sql`false`;
      return sql`EXISTS (SELECT 1 FROM ${applications} a
        WHERE a.workspace_id = ${scope.ctx.workspaceId} AND a.id = ${interviews.applicationId}
        AND a.job_role_id IN (${sql.join(
          viewer.roleIds.map((id) => sql`${id}::uuid`),
          sql`, `,
        )}))`;
  }
}

/** SQLSTATE KV002 from `interviews_guard` (migration 0012): the interview has started. */
export function isInterviewStarted(err: unknown): boolean {
  return pgErrorCode(err) === "KV002";
}

/** SQLSTATE KV003 from `interviews_guard`: the interview is cancelled, or can't be cancelled. */
export function isInterviewCancelled(err: unknown): boolean {
  return pgErrorCode(err) === "KV003";
}

/** Turn a guard refusal into its domain error (`INTERVIEW_STARTED`, `INTERVIEW_CANCELLED`). */
export function mapInterviewGuardError(err: unknown): unknown {
  if (isInterviewStarted(err)) return errors.interviewStarted();
  if (isInterviewCancelled(err)) return errors.interviewCancelled();
  return err;
}

async function guarded<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    throw mapInterviewGuardError(err);
  }
}

export type InterviewFields = {
  roundType: string;
  scheduledAt: Date;
  plannedDurationMin: number;
  note?: string | null;
};

/**
 * Insert an interview with its interviewers (Req 2.1). The `interviews_lock_rubric` trigger locks
 * the rubric version in the same transaction. Composite FKs reject an application, rubric
 * version, round type or interviewer of another workspace; the unique constraint a double
 * assignment.
 */
export async function insertInterview(
  scope: Scope,
  input: InterviewFields & {
    applicationId: string;
    rubricVersionId: string;
    createdBy: string;
    interviewerIds: string[];
  },
): Promise<Interview> {
  const [row] = await guarded(() =>
    scope.tx
      .insert(interviews)
      .values({
        workspaceId: scope.ctx.workspaceId,
        applicationId: input.applicationId,
        rubricVersionId: input.rubricVersionId,
        roundType: input.roundType,
        scheduledAt: input.scheduledAt,
        plannedDurationMin: input.plannedDurationMin,
        note: input.note ?? null,
        createdBy: input.createdBy,
      })
      .returning(),
  );
  if (!row) throw new Error("insert interview returned no row");
  await addParticipants(scope, row.id, input.interviewerIds);
  return row;
}

export async function getInterview(
  scope: Scope,
  interviewId: string,
  viewer: InterviewViewer,
  opts: { forUpdate?: boolean } = {},
): Promise<Interview | null> {
  const q = scope.tx
    .select()
    .from(interviews)
    .where(and(w(scope), eq(interviews.id, interviewId), visibleTo(scope, viewer)));
  const [row] = opts.forUpdate ? await q.for("update") : await q;
  return row ?? null;
}

export type InterviewListRow = Interview & { candidateId: string; jobRoleId: string };

/** Keyset cursor: the last row's `scheduledAt` and `id` (ascending order). */
export type InterviewCursor = { scheduledAt: Date; id: string };

/** Interviews the viewer may see, soonest first. Cancelled rows only when asked for. */
export async function listInterviews(
  scope: Scope,
  viewer: InterviewViewer,
  opts: {
    status?: Interview["status"];
    includeCancelled?: boolean;
    roleId?: string;
    applicationIds?: string[];
    from?: Date;
    to?: Date;
    after?: InterviewCursor;
    limit: number;
  },
): Promise<InterviewListRow[]> {
  if (opts.applicationIds && opts.applicationIds.length === 0) return [];
  const rows = await scope.tx
    .select({
      interview: interviews,
      candidateId: applications.candidateId,
      jobRoleId: applications.jobRoleId,
    })
    .from(interviews)
    .innerJoin(
      applications,
      and(
        eq(applications.workspaceId, interviews.workspaceId),
        eq(applications.id, interviews.applicationId),
      ),
    )
    .where(
      and(
        w(scope),
        visibleTo(scope, viewer),
        opts.status
          ? eq(interviews.status, opts.status)
          : opts.includeCancelled
            ? undefined
            : sql`${interviews.status} <> 'cancelled'`,
        opts.roleId ? eq(applications.jobRoleId, opts.roleId) : undefined,
        opts.applicationIds ? inArray(interviews.applicationId, opts.applicationIds) : undefined,
        opts.from ? gte(interviews.scheduledAt, opts.from) : undefined,
        opts.to ? lt(interviews.scheduledAt, opts.to) : undefined,
        opts.after
          ? or(
              gt(interviews.scheduledAt, opts.after.scheduledAt),
              and(
                eq(interviews.scheduledAt, opts.after.scheduledAt),
                gt(interviews.id, opts.after.id),
              ),
            )
          : undefined,
      ),
    )
    .orderBy(asc(interviews.scheduledAt), asc(interviews.id))
    .limit(opts.limit);
  return rows.map((r) => ({ ...r.interview, candidateId: r.candidateId, jobRoleId: r.jobRoleId }));
}

/** Reschedule (Req 2.5). The guard refuses changes to a cancelled interview (KV003). */
export async function updateInterview(
  scope: Scope,
  interviewId: string,
  input: Partial<InterviewFields>,
): Promise<Interview | null> {
  const [row] = await guarded(() =>
    scope.tx
      .update(interviews)
      .set({ ...input, updatedAt: new Date() })
      .where(and(w(scope), eq(interviews.id, interviewId)))
      .returning(),
  );
  return row ?? null;
}

/** Cancel (D10): final. The guard allows it only from `scheduled`. The plan is kept. */
export async function cancelInterview(
  scope: Scope,
  interviewId: string,
): Promise<Interview | null> {
  const [row] = await guarded(() =>
    scope.tx
      .update(interviews)
      .set({ status: "cancelled", updatedAt: new Date() })
      .where(and(w(scope), eq(interviews.id, interviewId)))
      .returning(),
  );
  return row ?? null;
}

/** Delete with its participants, plan and items (cascade). Started interviews are refused (KV002). */
export async function deleteInterview(scope: Scope, interviewId: string): Promise<boolean> {
  const rows = await guarded(() =>
    scope.tx
      .delete(interviews)
      .where(and(w(scope), eq(interviews.id, interviewId)))
      .returning({ id: interviews.id }),
  );
  return rows.length > 0;
}

/* ------------------------------------------------------------------------------ participants */

const pw = (scope: Scope) => eq(interviewParticipants.workspaceId, scope.ctx.workspaceId);

/** Assign interviewers. Assigning someone twice is a unique violation (Req 2.6). */
export async function addParticipants(
  scope: Scope,
  interviewId: string,
  userIds: string[],
): Promise<InterviewParticipant[]> {
  if (userIds.length === 0) return [];
  return scope.tx
    .insert(interviewParticipants)
    .values(userIds.map((userId) => ({ workspaceId: scope.ctx.workspaceId, interviewId, userId })))
    .returning();
}

export async function removeParticipants(
  scope: Scope,
  interviewId: string,
  userIds: string[],
): Promise<number> {
  if (userIds.length === 0) return 0;
  const rows = await scope.tx
    .delete(interviewParticipants)
    .where(
      and(
        pw(scope),
        eq(interviewParticipants.interviewId, interviewId),
        inArray(interviewParticipants.userId, userIds),
      ),
    )
    .returning({ id: interviewParticipants.id });
  return rows.length;
}

/** Make the assigned interviewers exactly `userIds`; rows that stay keep their `created_at`. */
export async function setParticipants(
  scope: Scope,
  interviewId: string,
  userIds: string[],
): Promise<{ added: string[]; removed: string[] }> {
  const current = (await listParticipants(scope, [interviewId])).map((p) => p.userId);
  const want = [...new Set(userIds)];
  const added = want.filter((id) => !current.includes(id));
  const removed = current.filter((id) => !want.includes(id));
  await removeParticipants(scope, interviewId, removed);
  await addParticipants(scope, interviewId, added);
  return { added, removed };
}

export type ParticipantRow = {
  interviewId: string;
  userId: string;
  email: string;
  displayName: string | null;
};

export async function listParticipants(
  scope: Scope,
  interviewIds: string[],
): Promise<ParticipantRow[]> {
  if (interviewIds.length === 0) return [];
  return scope.tx
    .select({
      interviewId: interviewParticipants.interviewId,
      userId: interviewParticipants.userId,
      email: users.email,
      displayName: users.displayName,
    })
    .from(interviewParticipants)
    .innerJoin(users, eq(users.id, interviewParticipants.userId))
    .where(and(pw(scope), inArray(interviewParticipants.interviewId, interviewIds)))
    .orderBy(asc(interviewParticipants.createdAt), asc(users.email));
}

export async function isParticipant(
  scope: Scope,
  interviewId: string,
  userId: string,
): Promise<boolean> {
  const [row] = await scope.tx
    .select({ id: interviewParticipants.id })
    .from(interviewParticipants)
    .where(
      and(
        pw(scope),
        eq(interviewParticipants.interviewId, interviewId),
        eq(interviewParticipants.userId, userId),
      ),
    )
    .limit(1);
  return Boolean(row);
}
