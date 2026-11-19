import { drizzle } from "drizzle-orm/node-postgres";
import pg from "pg";
import * as authSchema from "./auth-schema";
import * as publicSchema from "./schema";

const schema = { ...publicSchema, ...authSchema };

export function createDatabase(connectionString: string, options: { max?: number } = {}) {
  const pool = new pg.Pool({ connectionString, max: options.max ?? 10 });
  // An idle client whose connection drops (a database restart, a network blip) emits "error" on
  // the pool; with no listener Node treats it as unhandled and exits the whole process. pg has
  // already removed that client, and the next query opens a new connection, so ignoring it is
  // safe. The error carries no query text.
  pool.on("error", () => {});
  const db = drizzle(pool, { schema });
  return {
    db,
    pool,
    close: () => pool.end(),
  };
}

export type Database = ReturnType<typeof createDatabase>["db"];
export type Transaction = Parameters<Parameters<Database["transaction"]>[0]>[0];
