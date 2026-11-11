import { and, asc, eq, inArray, sql } from "drizzle-orm";
import type { Role } from "@ii/shared";
import type { Scope } from "../context";
import { users, workspaceMemberships, type WorkspaceMembership } from "../schema";

const w = (scope: Scope) => eq(workspaceMemberships.workspaceId, scope.ctx.workspaceId);

export async function insertMembership(
  scope: Scope,
  input: { userId: string; role: Role },
): Promise<WorkspaceMembership> {
  const [row] = await scope.tx
    .insert(workspaceMemberships)
    .values({ workspaceId: scope.ctx.workspaceId, userId: input.userId, role: input.role })
    .returning();
  if (!row) throw new Error("insert membership returned no row");
  return row;
}

export type MemberView = {
  membershipId: string;
  userId: string;
  email: string;
  displayName: string | null;
  role: Role;
  joinedAt: Date;
};

export async function listMembers(scope: Scope): Promise<MemberView[]> {
  return scope.tx
    .select({
      membershipId: workspaceMemberships.id,
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
      role: workspaceMemberships.role,
      joinedAt: workspaceMemberships.createdAt,
    })
    .from(workspaceMemberships)
    .innerJoin(users, eq(users.id, workspaceMemberships.userId))
    .where(w(scope))
    .orderBy(asc(users.email));
}

export async function getMembershipById(
  scope: Scope,
  membershipId: string,
): Promise<WorkspaceMembership | null> {
  const [row] = await scope.tx
    .select()
    .from(workspaceMemberships)
    .where(and(w(scope), eq(workspaceMemberships.id, membershipId)));
  return row ?? null;
}

export async function updateMembershipRole(
  scope: Scope,
  membershipId: string,
  role: Role,
): Promise<WorkspaceMembership | null> {
  const [row] = await scope.tx
    .update(workspaceMemberships)
    .set({ role, updatedAt: new Date() })
    .where(and(w(scope), eq(workspaceMemberships.id, membershipId)))
    .returning();
  return row ?? null;
}

export async function deleteMembership(scope: Scope, membershipId: string): Promise<boolean> {
  const rows = await scope.tx
    .delete(workspaceMemberships)
    .where(and(w(scope), eq(workspaceMemberships.id, membershipId)))
    .returning({ id: workspaceMemberships.id });
  return rows.length > 0;
}

/**
 * Lock the workspace's owner memberships for the rest of the transaction and return their IDs.
 * Used to enforce the last-owner rule without races (design.md "Last-owner rule").
 */
export async function lockOwnerMemberships(scope: Scope): Promise<string[]> {
  const rows = await scope.tx
    .select({ id: workspaceMemberships.id })
    .from(workspaceMemberships)
    .where(and(w(scope), eq(workspaceMemberships.role, "owner")))
    .orderBy(asc(workspaceMemberships.id))
    .for("update");
  return rows.map((r) => r.id);
}

export async function isMember(scope: Scope, userId: string): Promise<boolean> {
  const [row] = await scope.tx
    .select({ one: sql<number>`1` })
    .from(workspaceMemberships)
    .where(and(w(scope), eq(workspaceMemberships.userId, userId)));
  return Boolean(row);
}

/** The member of the current workspace with this email (lower-cased), if any. */
export async function findMemberByEmail(scope: Scope, email: string): Promise<MemberView | null> {
  const [row] = await scope.tx
    .select({
      membershipId: workspaceMemberships.id,
      userId: users.id,
      email: users.email,
      displayName: users.displayName,
      role: workspaceMemberships.role,
      joinedAt: workspaceMemberships.createdAt,
    })
    .from(workspaceMemberships)
    .innerJoin(users, eq(users.id, workspaceMemberships.userId))
    .where(and(w(scope), eq(users.email, email.toLowerCase())));
  return row ?? null;
}

/** Display info for users visible in this workspace (members, or the acting user). */
export async function getUserSummaries(
  scope: Scope,
  userIds: string[],
): Promise<Map<string, { email: string; displayName: string | null }>> {
  if (userIds.length === 0) return new Map();
  const rows = await scope.tx
    .select({ id: users.id, email: users.email, displayName: users.displayName })
    .from(users)
    .where(inArray(users.id, userIds));
  return new Map(rows.map((r) => [r.id, { email: r.email, displayName: r.displayName }]));
}
