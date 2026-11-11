import type { AuthSession, CurrentUser } from "@ii/shared";

export type UpsertUser = (input: {
  authProviderId: string;
  email: string;
  displayName: string | null;
}) => Promise<string>;

/**
 * Map an auth-provider session to our own user (Req 4.3). Creates the `users` row on first
 * sign-in and keeps email/name in sync afterwards. The database fast path makes repeat calls
 * read-only.
 */
export async function resolveUser(
  session: AuthSession,
  upsertUser: UpsertUser,
): Promise<CurrentUser> {
  const authProviderId = session.authProviderId.trim();
  const email = session.email.trim().toLowerCase();
  if (!authProviderId) throw new TypeError("session has no provider user ID");
  if (!/^[^\s@]+@[^\s@]+$/.test(email)) throw new TypeError("session has no valid email");
  const name = session.name?.trim() || null;

  const id = await upsertUser({ authProviderId, email, displayName: name });
  return { id, authProviderId, email, name, emailVerified: session.emailVerified };
}
