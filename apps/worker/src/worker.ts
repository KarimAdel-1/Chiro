import { createDatabase } from "@ii/database";
import { startHealthServer, type HealthServer } from "@ii/shared/health-server";
import { createStorage, type StorageConfig } from "@ii/storage";
import { JOB_NAMES, JOB_QUEUE_OPTIONS, JOBS } from "@ii/validation";
import { PgBoss } from "pg-boss";
import type { Logger } from "pino";
import { processCandidateFilesDelete } from "./jobs/candidate-files-delete";
import { processCvExtract, processCvExtractFailed } from "./jobs/cv-extract";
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
  // Queue options may name a dead letter queue, which must exist first: JOB_NAMES lists
  // dead letter queues before the queues that use them.

  await boss.createQueue(SYSTEM_PING);
  // createQueue keeps an existing queue's settings (first caller wins), so apply the current
  // ones explicitly: a queue created by an older version gets the same retry limit the
  // handlers reason about.
  for (const name of JOB_NAMES) {
    await boss.createQueue(name, JOB_QUEUE_OPTIONS[name]);
    await boss.updateQueue(name, JOB_QUEUE_OPTIONS[name]);
  }

  await boss.work(SYSTEM_PING, async () => handlePing());
  const deps = { db: database.db, storage, boss, logger };
  // includeMetadata: the handler needs the job's real retryLimit to know its last attempt.
  await boss.work(JOBS.cvExtract, { includeMetadata: true }, async (jobs) => {
    const results = [];
    for (const job of jobs) results.push(await processCvExtract(deps, job));
    return results;
  });
  await boss.work(JOBS.cvExtractFailed, async (jobs) => {
    const results = [];
    for (const job of jobs) results.push(await processCvExtractFailed(deps, job));
    return results;
  });
  await boss.work(JOBS.candidateFilesDelete, async (jobs) => {
    const results = [];
    for (const job of jobs) results.push(await processCandidateFilesDelete(deps, job));
    return results;
  });
  // `cv.parse` is registered by spec 04 task 12 (AI gateway). Until then its jobs wait
  // (retained 90 days, see JOB_QUEUE_OPTIONS).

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
