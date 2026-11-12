/**
 * Prepare an empty PostgreSQL server for the app: create the database, the app_migrator/app_user
 * roles and the pgboss schema, then apply migrations. Idempotent.
 *   DATABASE_SUPERUSER_URL=postgres://postgres:…@host:5432/postgres pnpm db:bootstrap
 * Used by CI. Locally, `pnpm db:local` does the same for the embedded server.
 * The app database name comes from DATABASE_MIGRATION_URL.
 */
import { loadEnv, migrationEnv } from "@ii/validation";
import pg from "pg";
import { z } from "zod";
import { bootstrapDatabase, runMigrations } from "../migrate";

const env = loadEnv(migrationEnv.extend({ DATABASE_SUPERUSER_URL: z.url() }));
const dbName = new URL(env.DATABASE_MIGRATION_URL).pathname.slice(1);
if (!/^[a-z_][a-z0-9_]*$/.test(dbName)) throw new Error("Unexpected database name.");

const admin = new pg.Client({ connectionString: env.DATABASE_SUPERUSER_URL });
await admin.connect();
const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [dbName]);
if (exists.rowCount === 0) await admin.query(`CREATE DATABASE ${dbName}`);
await admin.end();

const superuserDb = new URL(env.DATABASE_SUPERUSER_URL);
superuserDb.pathname = `/${dbName}`;
await bootstrapDatabase(superuserDb.toString());
await runMigrations(env.DATABASE_MIGRATION_URL);
console.warn("Database bootstrapped and migrated.");
