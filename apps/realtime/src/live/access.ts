import {
  getConsent,
  getMembership,
  getSession,
  isParticipant,
  withWorkspace,
  type Database,
  type InterviewSession,
} from "@ii/database";
import { can, type Role } from "@ii/shared";

/**
 * `session.join` checks (spec 06 Req 13.2, D2): membership, the permission, then assignment
 * (interview) or ownership (practice), an `in_progress` session and, for an interview, its own
 * bound consent. Any failure returns null: the socket is closed with 4403 and no detail.
 */
export type JoinGrant = { session: InterviewSession; role: Role };

export async function authorizeJoin(
  db: Database,
  userId: string,
  workspaceId: string,
  sessionId: string,
): Promise<JoinGrant | null> {
  const membership = await getMembership(db, userId, workspaceId);
  if (!membership) return null;
  const role = membership.role as Role;
  return withWorkspace(db, { workspaceId, userId }, async (scope) => {
    const session = await getSession(scope, sessionId);
    if (!session || session.status !== "in_progress") return null;
    if (session.kind === "practice") {
      if (!can(role, "practice.run") || session.startedBy !== userId) return null;
      return { session, role };
    }
    if (!can(role, "sessions.run") || !session.interviewId || !session.consentId) return null;
    if (session.startedBy !== userId) return null;
    if (!(await isParticipant(scope, session.interviewId, userId))) return null;
    const consent = await getConsent(scope, session.consentId);
    if (!consent || consent.sessionId !== session.id || consent.outcome !== "confirmed")
      return null;
    return { session, role };
  });
}

/** A dashboard socket (status only, no text): any member with `sessions.read`. */
export async function authorizeDashboard(
  db: Database,
  userId: string,
  workspaceId: string,
): Promise<Role | null> {
  const membership = await getMembership(db, userId, workspaceId);
  if (!membership || !can(membership.role as Role, "sessions.read")) return null;
  return membership.role as Role;
}
