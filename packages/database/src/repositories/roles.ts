import { and, asc, desc, eq, ilike, inArray, sql } from "drizzle-orm";
import type { JobRoleStatus, RequirementPriority } from "@ii/shared";
import type { Scope } from "../context";
import {
  applications,
  jobRequirements,
  jobRoleHiringManagers,
  jobRoles,
  pipelineStages,
  users,
  type JobRequirement,
  type JobRole,
} from "../schema";

const w = (scope: Scope) => eq(jobRoles.workspaceId, scope.ctx.workspaceId);

/** `null` = every role in the workspace; an array = only these IDs (spec 04 D3). */
export type RoleVisibility = string[] | null;

const visible = (ids: RoleVisibility) =>
  ids === null ? undefined : ids.length === 0 ? sql`false` : inArray(jobRoles.id, ids);

export function escapeLike(term: string): string {
  return term.replace(/[\\%_]/g, (c) => `\\${c}`);
}

export type RoleFields = {
  title: string;
  team?: string | null;
  seniority?: string | null;
  employmentType?: string | null;
  locationType?: string | null;
  salaryRange?: string | null;
  description?: string;
  status?: JobRoleStatus;
  interviewLanguage?: string;
};

export async function insertRole(scope: Scope, input: RoleFields & { createdBy: string }) {
  const [row] = await scope.tx
    .insert(jobRoles)
    .values({ workspaceId: scope.ctx.workspaceId, ...input })
    .returning();
  if (!row) throw new Error("insert role returned no row");
  return row;
}

export async function getRole(
  scope: Scope,
  roleId: string,
  visibleIds: RoleVisibility = null,
): Promise<JobRole | null> {
  const [row] = await scope.tx
    .select()
    .from(jobRoles)
    .where(and(w(scope), eq(jobRoles.id, roleId), visible(visibleIds)));
  return row ?? null;
}

export async function listRoles(
  scope: Scope,
  opts: { visibleIds?: RoleVisibility; status?: JobRoleStatus; q?: string } = {},
): Promise<JobRole[]> {
  return scope.tx
    .select()
    .from(jobRoles)
    .where(
      and(
        w(scope),
        visible(opts.visibleIds ?? null),
        opts.status ? eq(jobRoles.status, opts.status) : undefined,
        opts.q ? ilike(jobRoles.title, `%${escapeLike(opts.q)}%`) : undefined,
      ),
    )
    .orderBy(desc(jobRoles.createdAt), asc(jobRoles.id));
}

export async function updateRole(
  scope: Scope,
  roleId: string,
  input: Partial<RoleFields>,
): Promise<JobRole | null> {
  const [row] = await scope.tx
    .update(jobRoles)
    .set({ ...input, updatedAt: new Date() })
    .where(and(w(scope), eq(jobRoles.id, roleId)))
    .returning();
  return row ?? null;
}

/** Role IDs a hiring manager is assigned to (spec 04 D3). */
export async function roleIdsForHiringManager(scope: Scope, userId: string): Promise<string[]> {
  const rows = await scope.tx
    .select({ id: jobRoleHiringManagers.jobRoleId })
    .from(jobRoleHiringManagers)
    .where(
      and(
        eq(jobRoleHiringManagers.workspaceId, scope.ctx.workspaceId),
        eq(jobRoleHiringManagers.userId, userId),
      ),
    );
  return rows.map((r) => r.id);
}

export async function listHiringManagers(
  scope: Scope,
  roleIds: string[],
): Promise<{ roleId: string; userId: string; email: string; displayName: string | null }[]> {
  if (roleIds.length === 0) return [];
  return scope.tx
    .select({
      roleId: jobRoleHiringManagers.jobRoleId,
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
    })
    .from(jobRoleHiringManagers)
    .innerJoin(users, eq(users.id, jobRoleHiringManagers.userId))
    .where(
      and(
        eq(jobRoleHiringManagers.workspaceId, scope.ctx.workspaceId),
        inArray(jobRoleHiringManagers.jobRoleId, roleIds),
      ),
    )
    .orderBy(asc(users.email));
}

/** Replace a role's hiring managers. The composite FK rejects users who aren't members. */
export async function setHiringManagers(
  scope: Scope,
  roleId: string,
  userIds: string[],
): Promise<void> {
  await scope.tx
    .delete(jobRoleHiringManagers)
    .where(
      and(
        eq(jobRoleHiringManagers.workspaceId, scope.ctx.workspaceId),
        eq(jobRoleHiringManagers.jobRoleId, roleId),
      ),
    );
  const unique = [...new Set(userIds)];
  if (unique.length === 0) return;
  await scope.tx
    .insert(jobRoleHiringManagers)
    .values(
      unique.map((userId) => ({ workspaceId: scope.ctx.workspaceId, jobRoleId: roleId, userId })),
    );
}

export type RoleCounts = { applicants: number; interviewing: number; hired: number };

/**
 * Counts derived from real applications (Req 2.4): applicants = all; interviewing = active
 * stages after the first; hired = stages of kind `hired`.
 */
export async function roleCounts(
  scope: Scope,
  roleIds: string[],
): Promise<Map<string, RoleCounts>> {
  if (roleIds.length === 0) return new Map();
  const first = scope.tx
    .select({ position: sql<number>`min(${pipelineStages.position})` })
    .from(pipelineStages)
    .where(
      and(
        eq(pipelineStages.workspaceId, scope.ctx.workspaceId),
        eq(pipelineStages.kind, "active"),
        sql`${pipelineStages.archivedAt} IS NULL`,
      ),
    );
  const rows = await scope.tx
    .select({
      roleId: applications.jobRoleId,
      applicants: sql<number>`count(*)::int`,
      interviewing: sql<number>`count(*) FILTER (WHERE ${pipelineStages.kind} = 'active' AND ${pipelineStages.position} > (${first}))::int`,
      hired: sql<number>`count(*) FILTER (WHERE ${pipelineStages.kind} = 'hired')::int`,
    })
    .from(applications)
    .innerJoin(
      pipelineStages,
      and(
        eq(pipelineStages.workspaceId, applications.workspaceId),
        eq(pipelineStages.id, applications.stageId),
      ),
    )
    .where(
      and(
        eq(applications.workspaceId, scope.ctx.workspaceId),
        inArray(applications.jobRoleId, roleIds),
      ),
    )
    .groupBy(applications.jobRoleId);
  return new Map(rows.map((r) => [r.roleId, r]));
}

/**
 * Applications per role and stage key (the dashboard's hiring-stages table): stage keys are
 * the workspace's own; the caller groups them into columns.
 */
export async function stageCountsByRole(
  scope: Scope,
  roleIds: string[],
): Promise<{ roleId: string; stageKey: string; stageKind: string; n: number }[]> {
  if (roleIds.length === 0) return [];
  return scope.tx
    .select({
      roleId: applications.jobRoleId,
      stageKey: pipelineStages.key,
      stageKind: pipelineStages.kind,
      n: sql<number>`count(*)::int`,
    })
    .from(applications)
    .innerJoin(
      pipelineStages,
      and(
        eq(pipelineStages.workspaceId, applications.workspaceId),
        eq(pipelineStages.id, applications.stageId),
      ),
    )
    .where(
      and(
        eq(applications.workspaceId, scope.ctx.workspaceId),
        inArray(applications.jobRoleId, roleIds),
      ),
    )
    .groupBy(applications.jobRoleId, pipelineStages.key, pipelineStages.kind);
}

/* ------------------------------------------------------------------------------ requirements */

const rw = (scope: Scope) => eq(jobRequirements.workspaceId, scope.ctx.workspaceId);

export async function listRequirements(scope: Scope, roleId: string): Promise<JobRequirement[]> {
  return scope.tx
    .select()
    .from(jobRequirements)
    .where(and(rw(scope), eq(jobRequirements.jobRoleId, roleId)))
    .orderBy(asc(jobRequirements.position));
}

/** Requirements of several roles at once, in order (Roles screen cards). */
export async function listRequirementsForRoles(
  scope: Scope,
  roleIds: string[],
): Promise<JobRequirement[]> {
  if (roleIds.length === 0) return [];
  return scope.tx
    .select()
    .from(jobRequirements)
    .where(and(rw(scope), inArray(jobRequirements.jobRoleId, roleIds)))
    .orderBy(asc(jobRequirements.jobRoleId), asc(jobRequirements.position));
}

/**
 * Replace the ordered list (Req 3.2). Items with an `id` that belongs to this role keep it, so
 * later phases can keep citing them; unknown IDs are treated as new items.
 */
export async function replaceRequirements(
  scope: Scope,
  roleId: string,
  items: { id?: string; text: string; priority: RequirementPriority }[],
): Promise<JobRequirement[]> {
  const existing = await listRequirements(scope, roleId);
  const existingIds = new Set(existing.map((r) => r.id));
  const keep = new Set(
    items.map((i) => i.id).filter((id): id is string => !!id && existingIds.has(id)),
  );
  const removed = existing.filter((r) => !keep.has(r.id)).map((r) => r.id);
  if (removed.length > 0) {
    await scope.tx
      .delete(jobRequirements)
      .where(and(rw(scope), inArray(jobRequirements.id, removed)));
  }
  for (const [position, item] of items.entries()) {
    if (item.id && keep.has(item.id)) {
      await scope.tx
        .update(jobRequirements)
        .set({ text: item.text, priority: item.priority, position, updatedAt: new Date() })
        .where(and(rw(scope), eq(jobRequirements.id, item.id)));
    } else {
      await scope.tx.insert(jobRequirements).values({
        workspaceId: scope.ctx.workspaceId,
        jobRoleId: roleId,
        text: item.text,
        priority: item.priority,
        position,
      });
    }
  }
  return listRequirements(scope, roleId);
}
