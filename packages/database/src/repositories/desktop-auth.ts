import { and, eq, gt, isNull, lt, sql } from "drizzle-orm";
import type { Database } from "../client";
import { desktopAuthCodes } from "../schema";

/**
 * One-time desktop sign-in codes (spec 06 D1, Req 1). Not tenant-owned, like the auth tables:
 * a code belongs to a user, is stored only as a SHA-256 hash, lives 60 seconds and can be used
 * once. Rows older than a day are removed on each insert.
 */

export async function insertDesktopCode(
  db: Database,
  c: { codeHash: string; userId: string; codeChallenge: string; ttlSeconds?: number },
): Promise<void> {
  await db
    .delete(desktopAuthCodes)
    .where(lt(desktopAuthCodes.createdAt, sql`now() - interval '1 day'`));
  await db.insert(desktopAuthCodes).values({
    codeHash: c.codeHash,
    userId: c.userId,
    codeChallenge: c.codeChallenge,
    expiresAt: sql`now() + make_interval(secs => ${c.ttlSeconds ?? 60})` as unknown as Date,
  });
}

/**
 * Use a code: marks it used and returns its user and challenge, or null when it doesn't exist,
 * expired or was used already. One statement, so two concurrent exchanges can't both win.
 */
export async function consumeDesktopCode(
  db: Database,
  codeHash: string,
): Promise<{ userId: string; codeChallenge: string } | null> {
  const [row] = await db
    .update(desktopAuthCodes)
    .set({ usedAt: new Date() })
    .where(
      and(
        eq(desktopAuthCodes.codeHash, codeHash),
        isNull(desktopAuthCodes.usedAt),
        gt(desktopAuthCodes.expiresAt, sql`now()`),
      ),
    )
    .returning({ userId: desktopAuthCodes.userId, codeChallenge: desktopAuthCodes.codeChallenge });
  return row ?? null;
}
