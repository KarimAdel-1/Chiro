import { createDatabase } from "@ii/database";
import { startHealthServer, type HealthServer } from "@ii/shared/health-server";
import { PgBoss } from "pg-boss";
import type { Logger } from "pino";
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

  await boss.createQueue(SYSTEM_PING);
  await boss.work(SYSTEM_PING, async () => handlePing());

  const database = createDatabase(options.databaseUrl, { max: 2 });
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
      await database.close();
      logger.info("worker stopped");
    },
  };
}
