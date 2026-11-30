import { authSchema, type Database } from "@ii/database";
import { betterAuth, type BetterAuthPlugin } from "better-auth";
import { drizzleAdapter } from "better-auth/adapters/drizzle";
import type { EmailMessage } from "../email/mailer";
import { resetPasswordMessage, verifyEmailMessage } from "../email/templates";

/**
 * Better Auth configuration (ADR-005), as a plain factory so the Next.js app and CLI scripts
 * (demo seed) build the same auth with their own dependencies.
 */

const DAY = 60 * 60 * 24;

export type AuthDeps = {
  db: Database;
  secret: string;
  baseURL: string;
  appUrl: string;
  production: boolean;
  /** Fire-and-forget email sending. Must not throw. */
  sendEmail: (message: EmailMessage) => void;
  plugins?: BetterAuthPlugin[];
  /** false: refuse new accounts (SIGNUPS=closed); existing accounts still sign in. */
  signUpsOpen?: boolean;
};

export function createAuth(deps: AuthDeps) {
  return betterAuth({
    appName: "Chiro",
    baseURL: deps.baseURL,
    secret: deps.secret,
    trustedOrigins: [deps.appUrl],
    database: drizzleAdapter(deps.db, { provider: "pg", schema: authSchema.betterAuthTables }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: deps.signUpsOpen === false,
      minPasswordLength: 12,
      maxPasswordLength: 128,
      autoSignIn: true,
      // Soft verification: people can sign in straight away, but actions that rely on email
      // ownership (accepting an invitation) require a verified address.
      requireEmailVerification: false,
      resetPasswordTokenExpiresIn: 60 * 60,
      revokeSessionsOnPasswordReset: true,
      sendResetPassword: async ({ user, url }) => {
        // Not awaited: response time must not reveal whether the account exists.
        deps.sendEmail(resetPasswordMessage(user.email, user.name || null, url));
      },
    },
    emailVerification: {
      sendOnSignUp: true,
      autoSignInAfterVerification: true,
      expiresIn: 60 * 60,
      sendVerificationEmail: async ({ user, url }) => {
        deps.sendEmail(verifyEmailMessage(user.email, user.name || null, url));
      },
    },
    session: {
      expiresIn: 7 * DAY,
      updateAge: DAY,
      // Short cache: fewer session lookups, while revocation still takes effect within a minute.
      cookieCache: { enabled: true, maxAge: 60 },
    },
    rateLimit: {
      enabled: true,
      window: 60,
      max: 100,
      customRules: {
        "/sign-in/email": { window: 60, max: 5 },
        "/sign-up/email": { window: 60, max: 5 },
        "/request-password-reset": { window: 60, max: 3 },
        "/send-verification-email": { window: 60, max: 3 },
      },
    },
    advanced: {
      cookiePrefix: "ii",
      useSecureCookies: deps.production,
      // Behind Cloudflare Tunnel (ADR-002) the client IP arrives in cf-connecting-ip.
      ipAddress: { ipAddressHeaders: ["cf-connecting-ip", "x-forwarded-for"] },
    },
    telemetry: { enabled: false },
    plugins: deps.plugins ?? [],
  });
}

export type Auth = ReturnType<typeof createAuth>;
