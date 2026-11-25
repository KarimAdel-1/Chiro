import "server-only";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import {
  consumeDesktopCode,
  insertDesktopCode,
  listMyWorkspaces,
  recordAudit,
  schema,
  withUser,
  withWorkspace,
  type Database,
} from "@ii/database";
import { errors } from "@ii/shared";
import { DESKTOP_USER_AGENT_PREFIX } from "@ii/validation";
import { eq } from "drizzle-orm";
import { getBetterAuth } from "../auth/better-auth";

/**
 * Desktop sign-in (spec 06 D1, Req 1): the app opens the system browser with a PKCE S256
 * challenge; the signed-in web app returns a one-time code to `kiviro://auth`; the app exchanges
 * code + verifier for an ordinary Better Auth session token, used with the `bearer` plugin.
 * Desktop sessions are revocable and listed with the user's other sessions.
 */

const sha256hex = (s: string) => createHash("sha256").update(s).digest("hex");
const s256 = (verifier: string) => createHash("sha256").update(verifier).digest("base64url");

export async function createDesktopCode(
  db: Database,
  userId: string,
  challenge: string,
): Promise<string> {
  const code = randomBytes(32).toString("base64url");
  await insertDesktopCode(db, {
    codeHash: sha256hex(code),
    userId,
    codeChallenge: challenge,
    ttlSeconds: 60,
  });
  return code;
}

/** The app version from a `KiviroDesktop/<version>` user agent, for the audit (no other detail). */
export function desktopVersion(userAgent: string | null): string | null {
  if (!userAgent?.startsWith(DESKTOP_USER_AGENT_PREFIX)) return null;
  return userAgent.slice(DESKTOP_USER_AGENT_PREFIX.length).split(/\s/)[0]!.slice(0, 32) || null;
}

async function auditEverywhere(
  db: Database,
  userId: string,
  action: string,
  version: string | null,
) {
  for (const w of await listMyWorkspaces(db, userId)) {
    await withWorkspace(db, { workspaceId: w.workspaceId, userId }, (s) =>
      recordAudit(s, {
        action,
        resourceType: "user",
        resourceId: userId,
        metadata: { appVersion: version },
      }),
    );
  }
}

export async function exchangeDesktopCode(
  db: Database,
  input: { code: string; verifier: string; userAgent: string | null },
): Promise<{
  token: string;
  expiresAt: string;
  user: { id: string; name: string; email: string };
}> {
  const row = await consumeDesktopCode(db, sha256hex(input.code));
  if (!row) throw errors.desktopCodeInvalid();
  const expected = Buffer.from(row.codeChallenge);
  const actual = Buffer.from(s256(input.verifier));
  if (expected.length !== actual.length || !timingSafeEqual(expected, actual))
    throw errors.desktopCodeInvalid();
  const user = await withUser(db, row.userId, async (s) => {
    const [u] = await s.tx.select().from(schema.users).where(eq(schema.users.id, row.userId));
    return u ?? null;
  });
  if (!user) throw errors.desktopCodeInvalid();
  const ctx = await getBetterAuth().$context;
  const session = await ctx.internalAdapter.createSession(user.authProviderId, false, {
    userAgent: input.userAgent?.slice(0, 200) ?? null,
  });
  if (!session) throw errors.desktopCodeInvalid();
  await auditEverywhere(db, user.id, "desktop.signed_in", desktopVersion(input.userAgent));
  return {
    token: session.token,
    expiresAt: new Date(session.expiresAt).toISOString(),
    user: { id: user.id, name: user.displayName ?? user.email.split("@")[0]!, email: user.email },
  };
}

/** Revoke the desktop session behind this bearer token (sign-out, Req 1.5). */
export async function revokeDesktopSession(
  db: Database,
  userId: string,
  authorization: string | null,
  userAgent: string | null,
) {
  const token = authorization?.match(/^bearer\s+(.+)$/i)?.[1]?.trim();
  if (!token) throw errors.unauthenticated();
  const ctx = await getBetterAuth().$context;
  await ctx.internalAdapter.deleteSession(token.split(".")[0]!);
  await auditEverywhere(db, userId, "desktop.signed_out", desktopVersion(userAgent));
}

/**
 * The user's most recently active desktop session (spec 06 Req 27.2): its app version and when
 * it was last used. Null when the desktop app hasn't been signed in, or every session expired.
 */
export async function getDesktopPresence(
  authUserId: string,
): Promise<{ version: string | null; lastActiveAt: string } | null> {
  const ctx = await getBetterAuth().$context;
  const sessions = (await ctx.internalAdapter.listSessions(authUserId)) as {
    userAgent?: string | null;
    updatedAt: Date | string;
    expiresAt: Date | string;
  }[];
  const now = Date.now();
  const desktop = sessions
    .filter(
      (x) =>
        x.userAgent?.startsWith(DESKTOP_USER_AGENT_PREFIX) && new Date(x.expiresAt).getTime() > now,
    )
    .sort((a, b) => new Date(b.updatedAt).getTime() - new Date(a.updatedAt).getTime())[0];
  if (!desktop) return null;
  return {
    version: desktopVersion(desktop.userAgent ?? null),
    lastActiveAt: new Date(desktop.updatedAt).toISOString(),
  };
}

/**
 * Sign the desktop app out from the web (spec 06 Req 1.6, 1.7): revokes every unexpired
 * `KiviroDesktop/` session of this user. A capture in progress then follows D24 (live text stops
 * at once, recording within 5 minutes). Audited as `desktop.token_revoked` with a count only.
 */
export async function revokeAllDesktopSessions(
  db: Database,
  user: { id: string; authProviderId: string },
): Promise<{ revoked: number }> {
  const ctx = await getBetterAuth().$context;
  const sessions = (await ctx.internalAdapter.listSessions(user.authProviderId)) as {
    token: string;
    userAgent?: string | null;
  }[];
  const desktop = sessions.filter((x) => x.userAgent?.startsWith(DESKTOP_USER_AGENT_PREFIX));
  for (const x of desktop) await ctx.internalAdapter.deleteSession(x.token);
  if (desktop.length) {
    for (const w of await listMyWorkspaces(db, user.id)) {
      await withWorkspace(db, { workspaceId: w.workspaceId, userId: user.id }, (s) =>
        recordAudit(s, {
          action: "desktop.token_revoked",
          resourceType: "user",
          resourceId: user.id,
          metadata: { sessions: desktop.length },
        }),
      );
    }
  }
  return { revoked: desktop.length };
}
