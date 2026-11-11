import { readFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { migrate } from "drizzle-orm/node-postgres/migrator";
import pg from "pg";
import { createDatabase } from "./client";

const MIGRATIONS_DIR = fileURLToPath(new URL("../drizzle", import.meta.url));
const ROLES_SQL = fileURLToPath(
  new URL("../../../infra/postgres/init/01-roles.sql", import.meta.url),
);

/** Create the app_migrator/app_user roles and grants. Requires a superuser connection. */
export async function bootstrapDatabase(superuserUrl: string): Promise<void> {
  const client = new pg.Client({ connectionString: superuserUrl });
  await client.connect();
  try {
    await client.query(await readFile(ROLES_SQL, "utf8"));
  } finally {
    await client.end();
  }
}

/** Apply all pending migrations. Must connect as the schema owner (app_migrator). */
export async function runMigrations(migrationUrl: string): Promise<void> {
  const { db, close } = createDatabase(migrationUrl, { max: 1 });
  try {
    await migrate(db, { migrationsFolder: MIGRATIONS_DIR });
  } finally {
    await close();
  }
}
