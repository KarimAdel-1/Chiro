import "server-only";
import {
  findInvitationByTokenHash,
  findMemberByEmail,
  getUserSummaries,
  getWorkspace,
  insertInvitation,
  insertMembership,
  isMember,
  listPendingInvitations,
  markInvitationAccepted,
  recordAudit,
  revokeInvitation,
  revokePendingInvitationsForEmail,
  withWorkspace,
  type Database,
  type Scope,
} from "@ii/database";
import { errors, ROLE_LABELS, type CurrentUser, type Role } from "@ii/shared";
import type { InviteMemberInput } from "@ii/validation";
import type { EmailMessage } from "../email/mailer";
import { invitationMessage } from "../email/templates";
import { generateToken, hashToken, INVITATION_TTL_MS } from "./tokens";

export type InvitationView = {
  id: string;
  email: string;
  role: Role;
  invitedBy: { id: string; name: string | null; email: string } | null;
  expiresAt: string;
  createdAt: string;
};

export async function listInvitations(scope: Scope): Promise<InvitationView[]> {
  const rows = await listPendingInvitations(scope);
  const people = await getUserSummaries(scope, [...new Set(rows.map((r) => r.invitedBy))]);
  return rows.map((r) => {
    const by = people.get(r.invitedBy);
    return {
      id: r.id,
      email: r.email,
      role: r.role,
      invitedBy: by ? { id: r.invitedBy, name: by.displayName, email: by.email } : null,
      expiresAt: r.expiresAt.toISOString(),
      createdAt: r.createdAt.toISOString(),
    };
  });
}

/**
 * Invite someone (Req 6.1). Re-inviting the same email revokes the previous link. The raw token
 * is returned once (for the copy-link button) and emailed; only its hash is stored.
 */
export async function createInvitation(
  scope: Scope,
  actor: CurrentUser,
  input: InviteMemberInput,
  appUrl: string,
  now = new Date(),
): Promise<{ invitation: InvitationView; inviteUrl: string; email: EmailMessage }> {
  if (await findMemberByEmail(scope, input.email)) {
    throw errors.conflict("This person is already a member of the workspace.");
  }
  const workspace = await getWorkspace(scope);
  if (!workspace) throw errors.notFound("Workspace");

  const replaced = await revokePendingInvitationsForEmail(scope, input.email);
  const { token, tokenHash } = generateToken();
  const row = await insertInvitation(scope, {
    email: input.email,
    role: input.role,
    tokenHash,
    invitedBy: actor.id,
    expiresAt: new Date(now.getTime() + INVITATION_TTL_MS),
  });
  await recordAudit(scope, {
    action: "invitation.created",
    resourceType: "invitation",
    resourceId: row.id,
    metadata: { invitedEmail: row.email, role: row.role, replacedPending: replaced },
  });

  const inviteUrl = new URL(`/invite/${token}`, appUrl).toString();
  return {
    invitation: {
      id: row.id,
      email: row.email,
      role: row.role,
      invitedBy: { id: actor.id, name: actor.name, email: actor.email },
      expiresAt: row.expiresAt.toISOString(),
      createdAt: row.createdAt.toISOString(),
    },
    inviteUrl,
    email: invitationMessage({
      to: row.email,
      inviterName: actor.name ?? actor.email,
      workspaceName: workspace.name,
      roleLabel: ROLE_LABELS[row.role],
      url: inviteUrl,
    }),
  };
}

export async function revokeInvitationAudited(scope: Scope, invitationId: string): Promise<void> {
  const revoked = await revokeInvitation(scope, invitationId);
  if (!revoked) throw errors.notFound("Invitation");
  await recordAudit(scope, {
    action: "invitation.revoked",
    resourceType: "invitation",
    resourceId: invitationId,
    metadata: { invitedEmail: revoked.email, role: revoked.role },
  });
}

/**
 * Accept an invitation (Req 6.3–6.5). The caller must be signed in with a verified email that
 * matches the invitation. Membership, acceptance and audit are one transaction; a token can be
 * used once even under concurrent requests (markInvitationAccepted is conditional).
 */
export async function acceptInvitation(
  db: Database,
  user: CurrentUser,
  token: string,
  now = new Date(),
): Promise<{ workspace: { id: string; name: string; slug: string }; alreadyMember: boolean }> {
  if (!user.emailVerified) throw errors.emailNotVerified();

  const inv = await findInvitationByTokenHash(db, hashToken(token));
  if (!inv) throw errors.invitationInvalid();
  if (inv.revokedAt || inv.acceptedAt) {
    throw errors.invitationInvalid("This invitation is no longer valid. Ask for a new one.");
  }
  if (inv.expiresAt.getTime() <= now.getTime()) {
    throw errors.invitationInvalid("This invitation has expired. Ask for a new one.");
  }
  if (inv.email !== user.email.toLowerCase()) {
    throw errors.invitationInvalid(
      "This invitation was sent to a different email address. Sign in with that address to accept it.",
    );
  }

  return withWorkspace(db, { workspaceId: inv.workspaceId, userId: user.id }, async (scope) => {
    const accepted = await markInvitationAccepted(scope, inv.id, user.id);
    if (!accepted)
      throw errors.invitationInvalid("This invitation is no longer valid. Ask for a new one.");
    const alreadyMember = await isMember(scope, user.id);
    if (!alreadyMember) await insertMembership(scope, { userId: user.id, role: inv.role });
    await recordAudit(scope, {
      action: "invitation.accepted",
      resourceType: "invitation",
      resourceId: inv.id,
      metadata: { role: inv.role, alreadyMember },
    });
    const workspace = await getWorkspace(scope);
    if (!workspace) throw errors.notFound("Workspace");
    return {
      workspace: { id: workspace.id, name: workspace.name, slug: workspace.slug },
      alreadyMember,
    };
  });
}
