import { sql } from "drizzle-orm";
import type { Database, Transaction } from "./client";

/**
 * Tenant isolation, layer 2 (design.md). Repository functions that touch tenant data take a
 * `Scope`, and the only way to obtain one is `withWorkspace`, which also sets the RLS context
 * for layer 3. A `Scope` is only valid inside the callback it was passed to.
 */

declare const scopeBrand: unique symbol;

export type WorkspaceContext = {
  workspaceId: string;
  /** Acting user, if any (null for system jobs). Used by RLS on `users` and by audit events. */
  userId: string | null;
};

export type Scope = {
  readonly tx: Transaction;
  readonly ctx: Readonly<WorkspaceContext>;
  readonly [scopeBrand]: true;
};

export type UserScope = {
  readonly tx: Transaction;
  readonly userId: string;
};

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

export function isUuid(value: unknown): value is string {
  return typeof value === "string" && UUID_RE.test(value);
}

function assertUuid(value: string | null, name: string): void {
  if (value !== null && !isUuid(value)) throw new TypeError(`${name} must be a UUID`);
}

/** Run `fn` in a transaction scoped to one workspace. RLS settings are transaction-local. */
export async function withWorkspace<T>(
  db: Database,
  ctx: WorkspaceContext,
  fn: (scope: Scope) => Promise<T>,
): Promise<T> {
  assertUuid(ctx.workspaceId, "workspaceId");
  assertUuid(ctx.userId, "userId");
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.workspace_id', ${ctx.workspaceId}, true),
                 set_config('app.user_id', ${ctx.userId ?? ""}, true)`,
    );
    return fn({ tx, ctx: Object.freeze({ ...ctx }) } as Scope);
  });
}

/** Run `fn` in a transaction where only the acting user's own `users` row is visible. */
export async function withUser<T>(
  db: Database,
  userId: string,
  fn: (scope: UserScope) => Promise<T>,
): Promise<T> {
  assertUuid(userId, "userId");
  return db.transaction(async (tx) => {
    await tx.execute(
      sql`SELECT set_config('app.workspace_id', '', true), set_config('app.user_id', ${userId}, true)`,
    );
    return fn({ tx, userId });
  });
}
