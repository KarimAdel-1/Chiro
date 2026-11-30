import "server-only";
import { nextCookies } from "better-auth/next-js";
import { bearer } from "better-auth/plugins";
import { getDb } from "../db";
import { sendInBackground } from "../email";
import { getEnv } from "../env";
import { createAuth, type Auth } from "./config";

const globalForAuth = globalThis as typeof globalThis & { __iiBetterAuth?: Auth };

/** The app's Better Auth instance (created lazily, so builds never need secrets). */
export function getBetterAuth(): Auth {
  if (!globalForAuth.__iiBetterAuth) {
    const env = getEnv();
    globalForAuth.__iiBetterAuth = createAuth({
      db: getDb(),
      secret: env.BETTER_AUTH_SECRET,
      baseURL: env.BETTER_AUTH_URL,
      appUrl: env.APP_URL,
      production: env.NODE_ENV === "production",
      sendEmail: (message) => sendInBackground(message),
      signUpsOpen: env.SIGNUPS !== "closed",
      // `bearer`: the desktop app sends `Authorization: Bearer <session token>` (spec 06 D1).
      plugins: [nextCookies(), bearer()],
    });
  }
  return globalForAuth.__iiBetterAuth;
}
