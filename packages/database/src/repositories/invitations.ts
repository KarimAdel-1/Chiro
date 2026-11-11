import { and, desc, eq, gt, isNull } from "drizzle-orm";
import type { Role } from "@ii/shared";
import type { Scope } from "../context";
import { invitations, type Invitation } from "../schema";

const w = (scope: Scope) => eq(invitations.workspaceId, scope.ctx.workspaceId);

export async function insertInvitation(
  scope: Scope,
  input: { email: string; role: Role; tokenHash: string; invitedBy: string; expiresAt: Date },
): Promise<Invitation> {
  const [row] = await scope.tx
    .insert(invitations)
    .values({
      workspaceId: scope.ctx.workspaceId,
      email: input.email.toLowerCase(),
      role: input.role,
      tokenHash: input.tokenHash,
      invitedBy: input.invitedBy,
      expiresAt: input.expiresAt,
    })
    .returning();
  if (!row) throw new Error("insert invitation returned no row");
  return row;
}

export type InvitationView = Omit<Invitation, "tokenHash">;

const viewColumns = {
  id: invitations.id,
  workspaceId: invitations.workspaceId,
  email: invitations.email,
  role: invitations.role,
  invitedBy: invitations.invitedBy,
  expiresAt: invitations.expiresAt,
  acceptedAt: invitations.acceptedAt,
  acceptedBy: invitations.acceptedBy,
  revokedAt: invitations.revokedAt,
  createdAt: invitations.createdAt,
};

/** Pending = not accepted, not revoked, not expired. Never returns token hashes. */
export async function listPendingInvitations(
  scope: Scope,
  now = new Date(),
): Promise<InvitationView[]> {
  return scope.tx
    .select(viewColumns)
    .from(invitations)
    .where(
      and(
        w(scope),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
        gt(invitations.expiresAt, now),
      ),
    )
    .orderBy(desc(invitations.createdAt));
}

export async function revokeInvitation(
  scope: Scope,
  invitationId: string,
): Promise<InvitationView | null> {
  const [row] = await scope.tx
    .update(invitations)
    .set({ revokedAt: new Date() })
    .where(
      and(
        w(scope),
        eq(invitations.id, invitationId),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
      ),
    )
    .returning(viewColumns);
  return row ?? null;
}

/** Marks a pending invitation accepted. Returns null if it was already used or revoked (race-safe). */
export async function markInvitationAccepted(
  scope: Scope,
  invitationId: string,
  userId: string,
): Promise<InvitationView | null> {
  const [row] = await scope.tx
    .update(invitations)
    .set({ acceptedAt: new Date(), acceptedBy: userId })
    .where(
      and(
        w(scope),
        eq(invitations.id, invitationId),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
      ),
    )
    .returning(viewColumns);
  return row ?? null;
}

/** Revoke every pending invitation for this email (used when re-inviting). Returns the count. */
export async function revokePendingInvitationsForEmail(
  scope: Scope,
  email: string,
): Promise<number> {
  const rows = await scope.tx
    .update(invitations)
    .set({ revokedAt: new Date() })
    .where(
      and(
        w(scope),
        eq(invitations.email, email.toLowerCase()),
        isNull(invitations.acceptedAt),
        isNull(invitations.revokedAt),
      ),
    )
    .returning({ id: invitations.id });
  return rows.length;
}
