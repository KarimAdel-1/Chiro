import "server-only";
import { isUniqueViolation, upsertUser } from "@ii/database";
import { errors, type AuthService, type AuthSession, type CurrentUser } from "@ii/shared";
import { getDb } from "../db";
import { getEnv } from "../env";
import { getBetterAuth } from "./better-auth";
import { resolveUser } from "./resolve-user";
import { TestAuthService } from "./test-auth-service";

class BetterAuthService implements AuthService {
  async getSession(req: Request): Promise<AuthSession | null> {
    const result = await getBetterAuth().api.getSession({ headers: req.headers });
    if (!result) return null;
    return {
      authProviderId: result.user.id,
      email: result.user.email,
      name: result.user.name,
      emailVerified: result.user.emailVerified,
    };
  }
}

/**
 * Pick the AuthService for this process. The fake is used only under NODE_ENV=test, and
 * `assertAuthConfiguration` (called at server start) refuses to run production with it.
 */
export function selectAuthService(nodeEnv: string): AuthService {
  return nodeEnv === "test" ? new TestAuthService(nodeEnv) : new BetterAuthService();
}

let service: AuthService | undefined;

export function getAuthService(): AuthService {
  service ??= selectAuthService(getEnv().NODE_ENV);
  return service;
}

/** Startup assertion (Req 4.6): production must never authenticate with the test service. */
export function assertAuthConfiguration(nodeEnv: string, auth: AuthService): void {
  if (nodeEnv === "production" && auth instanceof TestAuthService) {
    throw new Error("Refusing to start: the test AuthService is configured in production");
  }
}

/** The signed-in user for this request, or null. Creates our `users` row on first sign-in. */
export async function getCurrentUser(req: Request): Promise<CurrentUser | null> {
  const session = await getAuthService().getSession(req);
  if (!session) return null;
  try {
    return await resolveUser(session, (input) => upsertUser(getDb(), input));
  } catch (err) {
    // Another sign-in identity already owns this email. Never merge accounts silently.
    if (isUniqueViolation(err, "users_email_unique")) {
      throw errors.conflict("This email is linked to a different account. Contact support.");
    }
    throw err;
  }
}
