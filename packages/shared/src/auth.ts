/**
 * Authentication boundary (design.md "AuthService"). The app depends only on this interface,
 * so the provider (Better Auth today) stays replaceable and tests can use a fake.
 */

export type AuthSession = {
  /** The auth provider's stable user ID. Maps to `users.auth_provider_id`. */
  authProviderId: string;
  email: string;
  name?: string | null;
  emailVerified: boolean;
};

export interface AuthService {
  /** Returns the signed-in session for this request, or null. Never throws for "signed out". */
  getSession(req: Request): Promise<AuthSession | null>;
}

/** The authenticated user as the rest of the app sees it: our own `users.id`, never the provider's. */
export type CurrentUser = {
  id: string;
  authProviderId: string;
  email: string;
  name: string | null;
  emailVerified: boolean;
};
