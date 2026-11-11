/**
 * No-Docker local PostgreSQL: `pnpm db:local`.
 * Starts a persistent embedded PostgreSQL on port 5433 (data in <repo>/.pgdata), creates the
 * database and roles, applies migrations, and keeps running until Ctrl+C.
 * Matches the URLs in .env.example.
 */
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { bootstrapDatabase, runMigrations } from "../migrate";

const DATA_DIR = fileURLToPath(new URL("../../../../.pgdata", import.meta.url));
const PORT = Number(process.env.LOCAL_PG_PORT ?? 5433);
const DB = "interview_intelligence";

const server = new EmbeddedPostgres({
  databaseDir: DATA_DIR,
  user: "postgres",
  password: "postgres",
  port: PORT,
  persistent: true,
  onLog: () => {},
  onError: (e) => console.error(String(e)),
});

try {
  if (!existsSync(DATA_DIR)) await server.initialise();
  await server.start();
} catch (e) {
  console.error(
    `Could not start PostgreSQL on port ${PORT}. Is another server using it? ` +
      `Set LOCAL_PG_PORT to use a different port. (${String(e)})`,
  );
  process.exit(1);
}

const admin = new pg.Client({
  connectionString: `postgres://postgres:postgres@127.0.0.1:${PORT}/postgres`,
});
await admin.connect();
const exists = await admin.query("SELECT 1 FROM pg_database WHERE datname = $1", [DB]);
if (exists.rowCount === 0) await admin.query(`CREATE DATABASE ${DB}`);
await admin.end();

await bootstrapDatabase(`postgres://postgres:postgres@127.0.0.1:${PORT}/${DB}`);
await runMigrations(`postgres://app_migrator:app_migrator@127.0.0.1:${PORT}/${DB}`);

console.warn(`PostgreSQL running on 127.0.0.1:${PORT} (database "${DB}"). Press Ctrl+C to stop.`);

const shutdown = async () => {
  await server.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
