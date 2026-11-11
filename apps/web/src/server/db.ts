import "server-only";
import { createDatabase, type Database } from "@ii/database";
import { sql } from "drizzle-orm";
import { getEnv } from "./env";

type DbHandle = ReturnType<typeof createDatabase>;

// One pool per process. Kept on globalThis so dev hot-reloads don't open a new pool each time.
const globalForDb = globalThis as typeof globalThis & { __iiDb?: DbHandle };

/** The app database connection (role app_user, so RLS always applies). */
export function getDb(): Database {
  globalForDb.__iiDb ??= createDatabase(getEnv().DATABASE_URL, { max: 10 });
  return globalForDb.__iiDb.db;
}

export async function pingDb(): Promise<boolean> {
  try {
    await getDb().execute(sql`select 1`);
    return true;
  } catch {
    return false;
  }
}
