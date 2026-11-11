import type { AuthService, AuthSession } from "@ii/shared";

export const TEST_AUTH_HEADER = "x-test-auth-session";

/**
 * Test-only AuthService (Req 4.6): reads the session from a request header so integration tests
 * can act as any user without a browser. It refuses to exist outside NODE_ENV=test.
 */
export class TestAuthService implements AuthService {
  constructor(nodeEnv: string | undefined = process.env.NODE_ENV) {
    if (nodeEnv !== "test") {
      throw new Error("TestAuthService can only be used when NODE_ENV=test");
    }
  }

  async getSession(req: Request): Promise<AuthSession | null> {
    const raw = req.headers.get(TEST_AUTH_HEADER);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<AuthSession>;
    if (!parsed.authProviderId || !parsed.email) return null;
    return {
      authProviderId: parsed.authProviderId,
      email: parsed.email,
      name: parsed.name ?? null,
      emailVerified: parsed.emailVerified ?? true,
    };
  }
}

/** Headers for a request made as `session` in tests. */
export function testAuthHeaders(
  session: Partial<AuthSession> & { authProviderId: string; email: string },
): Record<string, string> {
  return { [TEST_AUTH_HEADER]: JSON.stringify(session) };
}
