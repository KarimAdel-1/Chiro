import type { ChildProcess } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import EmbeddedPostgres from "embedded-postgres";
import pg from "pg";
import { bootstrapDatabase, runMigrations } from "../migrate";

export type TestDatabaseUrls = {
  superuserUrl: string;
  migrationUrl: string;
  appUrl: string;
};

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = createServer();
    srv.once("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const addr = srv.address();
      srv.close(() =>
        typeof addr === "object" && addr ? resolve(addr.port) : reject(new Error("no port")),
      );
    });
  });
}

const DB_NAME = "interview_intelligence_test";

function withDb(url: string, db: string, user?: string, password?: string): string {
  const u = new URL(url);
  u.pathname = `/${db}`;
  if (user) u.username = user;
  if (password) u.password = password;
  return u.toString();
}

/**
 * Start a throwaway database for integration tests, bootstrapped and migrated.
 * Uses TEST_SUPERUSER_DATABASE_URL (e.g. a CI service container) if set,
 * otherwise the embedded PostgreSQL binaries installed in node_modules (no Docker needed).
 */
export async function startTestDatabase(): Promise<{
  urls: TestDatabaseUrls;
  stop: () => Promise<void>;
}> {
  const external = process.env.TEST_SUPERUSER_DATABASE_URL;
  let stopServer: () => Promise<void> = async () => {};
  let adminUrl: string;

  if (external) {
    adminUrl = external;
  } else {
    const dir = await mkdtemp(join(tmpdir(), "ii-pg-"));
    const port = await freePort();
    const server = new EmbeddedPostgres({
      databaseDir: dir,
      user: "postgres",
      password: "postgres",
      port,
      // We delete the data folder ourselves: the library's own delete (persistent: false)
      // throws EBUSY on Windows while the killed server still holds files, and then stop()
      // rejects before anything else is cleaned up.
      persistent: true,
      onLog: () => {},
      onError: () => {},
    });
    await server.initialise();
    await server.start();
    adminUrl = `postgres://postgres:postgres@127.0.0.1:${port}/postgres`;
    // embedded-postgres keeps the server's child process privately and never closes its output
    // pipes. On Windows they can stay open after `stop()` (taskkill), which keeps the test
    // runner from exiting ("close timed out"). Close them ourselves after stopping.
    const child = (server as unknown as { process?: ChildProcess }).process;
    stopServer = async () => {
      try {
        await server.stop();
      } finally {
        child?.stdout?.destroy();
        child?.stderr?.destroy();
        child?.unref();
        // Windows releases the files a moment after the process exits: retry on EBUSY.
        await rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 300 }).catch(
          () => {},
        );
      }
    };
  }

  const admin = new pg.Client({ connectionString: adminUrl });
  await admin.connect();
  await admin.query(`DROP DATABASE IF EXISTS ${DB_NAME} WITH (FORCE)`);
  await admin.query(`CREATE DATABASE ${DB_NAME}`);
  await admin.end();

  const superuserUrl = withDb(adminUrl, DB_NAME);
  await bootstrapDatabase(superuserUrl);
  const migrationUrl = withDb(adminUrl, DB_NAME, "app_migrator", "app_migrator");
  const appUrl = withDb(adminUrl, DB_NAME, "app_user", "app_user");
  await runMigrations(migrationUrl);

  return { urls: { superuserUrl, migrationUrl, appUrl }, stop: stopServer };
}
