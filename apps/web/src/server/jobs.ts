import "server-only";
import type { Scope } from "@ii/database";
import {
  JOB_NAMES,
  JOB_PAYLOADS,
  JOB_QUEUE_OPTIONS,
  type JobName,
  type JobPayload,
} from "@ii/validation";
import { sql } from "drizzle-orm";
import { fromDrizzle, PgBoss } from "pg-boss";
import { getEnv } from "./env";
import { getLogger } from "./logger";

/**
 * Producer side of the job queue (ADR-004). The web app only sends jobs; the worker processes
 * them. Jobs are sent through the caller's workspace transaction, so a job exists only if the
 * data it acts on was committed (design.md, CV upload).
 */

const globalForJobs = globalThis as typeof globalThis & { __iiBoss?: Promise<PgBoss> };

async function startBoss(): Promise<PgBoss> {
  const boss = new PgBoss({
    connectionString: getEnv().DATABASE_URL,
    // Producer only: no maintenance or cron in the web process; the worker owns both.
    supervise: false,
    schedule: false,
    // The schema is created by the database bootstrap; the app role cannot create schemas.
    createSchema: false,
    max: 2,
  });
  boss.on("error", (err) =>
    getLogger().error({ code: (err as { code?: string }).code }, "pg-boss error"),
  );
  await boss.start();
  // Idempotent; the worker creates the same queues. `send` needs the queue to exist.
  for (const name of JOB_NAMES) await boss.createQueue(name, JOB_QUEUE_OPTIONS[name]);
  return boss;
}

/** The process-wide pg-boss producer, started on first use. */
export function getJobQueue(): Promise<PgBoss> {
  if (!globalForJobs.__iiBoss) {
    globalForJobs.__iiBoss = startBoss().catch((err: unknown) => {
      // Let the next call retry instead of caching a failed start.
      globalForJobs.__iiBoss = undefined;
      throw err;
    });
  }
  return globalForJobs.__iiBoss;
}

/** Stop the producer (tests and graceful shutdown). */
export async function stopJobQueue(): Promise<void> {
  const pending = globalForJobs.__iiBoss;
  globalForJobs.__iiBoss = undefined;
  if (pending) await (await pending).stop({ graceful: false });
}

/**
 * Enqueue a job inside the workspace transaction. The payload is validated against the shared
 * job contract and must belong to the scope's workspace. Returns the job ID.
 */
export async function enqueue<N extends JobName>(
  scope: Scope,
  name: N,
  data: JobPayload<N>,
): Promise<string> {
  const payload = JOB_PAYLOADS[name].parse(data);
  if (payload.workspaceId !== scope.ctx.workspaceId) {
    throw new Error("job payload workspace does not match the transaction scope");
  }
  const boss = await getJobQueue();
  const id = await boss.send(name, payload, { db: fromDrizzle(scope.tx, sql) });
  if (!id) throw new Error(`job ${name} was not created`);
  return id;
}
