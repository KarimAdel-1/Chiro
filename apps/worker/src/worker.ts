import { createDatabase } from "@ii/database";
import { startHealthServer, type HealthServer } from "@ii/shared/health-server";
import { createStorage, type StorageConfig } from "@ii/storage";
import { JOB_NAMES, JOB_QUEUE_OPTIONS, JOBS } from "@ii/validation";
import { PgBoss } from "pg-boss";
import type { Logger } from "pino";
import { processCvExtract } from "./jobs/cv-extract";
import { handlePing, SYSTEM_PING } from "./jobs/ping";

export type RunningWorker = {
  boss: PgBoss;
  health: HealthServer;
  stop: () => Promise<void>;
};

/**
 * Start the job worker: pg-boss on PostgreSQL (its own `pgboss` schema, created by the
 * bootstrap and owned by app_user), the registered handlers, and the health server.
 * Handlers receive IDs and must load data through tenant-scoped repositories.
 */
export async function startWorker(options: {
  databaseUrl: string;
  storage: StorageConfig;
  healthPort: number;
  logger: Logger;
}): Promise<RunningWorker> {
  const { logger } = options;

  const boss = new PgBoss({
    connectionString: options.databaseUrl,
    // The schema is created by the database bootstrap; the app role cannot create schemas.
    createSchema: false,
  });
  boss.on("error", (err) =>
    logger.error({ code: (err as { code?: string }).code }, "pg-boss error"),
  );
  await boss.start();

  const database = createDatabase(options.databaseUrl, { max: 4 });
  const storage = createStorage(options.storage);

  await boss.createQueue(SYSTEM_PING);
  // Same options as the web producer: pg-boss keeps the first caller's settings.
  for (const name of JOB_NAMES) await boss.createQueue(name, JOB_QUEUE_OPTIONS[name]);

  await boss.work(SYSTEM_PING, async () => handlePing());
  await boss.work(JOBS.cvExtract, async (jobs) => {
    const deps = { db: database.db, storage, boss, logger };
    const results = [];
    for (const job of jobs) results.push(await processCvExtract(deps, job));
    return results;
  });
  // `cv.parse` is registered by spec 02/04 task 12 (AI gateway). Until then its jobs wait.

  const ping = async () => {
    await database.pool.query("select 1");
    return true;
  };
  const health = await startHealthServer({
    port: options.healthPort,
    checks: {
      database: ping,
      queue: async () => (await boss.schemaVersion()) !== null,
    },
  });

  logger.info({ healthPort: health.port }, "worker started");

  return {
    boss,
    health,
    stop: async () => {
      await health.close();
      await boss.stop({ graceful: true, timeout: 10_000 });
      storage.destroy();
      await database.close();
      logger.info("worker stopped");
    },
  };
}
