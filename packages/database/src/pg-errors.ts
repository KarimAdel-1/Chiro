/**
 * Helpers for PostgreSQL errors. Drizzle wraps driver errors ("Failed query: …"), so the
 * original error with its SQLSTATE code is on `cause`.
 */

type PgLike = { code?: unknown; constraint?: unknown; cause?: unknown };

function findPgError(err: unknown, depth = 0): PgLike | undefined {
  if (!err || typeof err !== "object" || depth > 5) return undefined;
  const e = err as PgLike;
  if (typeof e.code === "string" && /^[0-9A-Z]{5}$/.test(e.code)) return e;
  return findPgError(e.cause, depth + 1);
}

export function pgErrorCode(err: unknown): string | undefined {
  return findPgError(err)?.code as string | undefined;
}

/** True for a unique violation (23505), optionally on one named constraint. */
export function isUniqueViolation(err: unknown, constraint?: string): boolean {
  const pg = findPgError(err);
  if (pg?.code !== "23505") return false;
  return constraint === undefined || pg.constraint === constraint;
}
