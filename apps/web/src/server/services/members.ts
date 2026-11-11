import "server-only";
import {
  deleteMembership,
  getMembershipById,
  listMembers,
  lockOwnerMemberships,
  recordAudit,
  updateMembershipRole,
  type Scope,
} from "@ii/database";
import { errors, type Role } from "@ii/shared";

export type MemberView = {
  membershipId: string;
  userId: string;
  email: string;
  name: string | null;
  role: Role;
  joinedAt: string;
  isYou: boolean;
};

export async function listMembersView(scope: Scope, actorId: string): Promise<MemberView[]> {
  const rows = await listMembers(scope);
  return rows.map((m) => ({
    membershipId: m.membershipId,
    userId: m.userId,
    email: m.email,
    name: m.displayName,
    role: m.role,
    joinedAt: m.joinedAt.toISOString(),
    isYou: m.userId === actorId,
  }));
}

/**
 * Last-owner rule (design.md): lock the workspace's owner rows FIRST, then read the target, so two
 * concurrent demotions/removals serialise and the second one sees the first one's result.
 */
async function lockAndCheck(
  scope: Scope,
  membershipId: string,
  losesOwnership: (role: Role) => boolean,
) {
  const owners = await lockOwnerMemberships(scope);
  const target = await getMembershipById(scope, membershipId);
  if (!target) throw errors.notFound("Member");
  if (losesOwnership(target.role) && owners.includes(target.id) && owners.length <= 1) {
    throw errors.lastOwner();
  }
  return target;
}

export async function changeMemberRole(
  scope: Scope,
  membershipId: string,
  role: Role,
): Promise<{ role: Role }> {
  const target = await lockAndCheck(
    scope,
    membershipId,
    (current) => current === "owner" && role !== "owner",
  );
  if (target.role === role) return { role };
  const updated = await updateMembershipRole(scope, membershipId, role);
  if (!updated) throw errors.notFound("Member");
  await recordAudit(scope, {
    action: "member.role_changed",
    resourceType: "membership",
    resourceId: membershipId,
    metadata: { from: target.role, to: role },
  });
  return { role };
}

export async function removeMember(scope: Scope, membershipId: string): Promise<void> {
  const target = await lockAndCheck(scope, membershipId, (current) => current === "owner");
  const deleted = await deleteMembership(scope, membershipId);
  if (!deleted) throw errors.notFound("Member");
  await recordAudit(scope, {
    action: "member.removed",
    resourceType: "membership",
    resourceId: membershipId,
    metadata: { role: target.role },
  });
}
