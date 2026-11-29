import {
  createAiRuntime,
  ocrDocument,
  PROMPTS_DIR,
  type LlmProvider,
  type ModelConfig,
  type FileTranscriber,
  type ModelPrice,
} from "@ii/ai";
import { createDatabase, type WorkspaceContext } from "@ii/database";
import { startHealthServer, type HealthServer } from "@ii/shared/health-server";
import { createStorage, type StorageConfig } from "@ii/storage";
import { JOB_NAMES, JOB_QUEUE_OPTIONS, JOBS } from "@ii/validation";
import { sql } from "drizzle-orm";
import { fromDrizzle, PgBoss } from "pg-boss";
import type { Logger } from "pino";
import {
  processCvParse,
  processInterviewPrepStart,
  processAssessmentStart,
  processWorkflowRun,
  processWorkflowRunFailed,
} from "./jobs/ai";
import { processPracticePurge, processTermCachePurge } from "./jobs/live";
import { processRecordingRetention, processTranscriptRetention } from "./jobs/retention";
import { processMediaFinalize, processSessionFinalize, processSessionSweep } from "./jobs/sessions";
import { processTranscriptFinal } from "./jobs/transcript";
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
  /** AI provider and models. Without it, AI jobs aren't consumed and wait in their queues. */
  ai?: {
    provider: LlmProvider;
    models: ModelConfig;
    prices?: Readonly<Record<string, ModelPrice>>;
    cancelPollMs?: number;
    /** ADR-032: file transcription for the final transcript. */
    transcriber?: { provider: FileTranscriber; model: string };
    /** ADR-035: the provider tier for background calls. */
    backgroundServiceTier?: "flex";
  };
  /** ffmpeg binary for decoding recordings (ADR-032). */
  ffmpeg?: string;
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
  const ai = options.ai
    ? createAiRuntime({
        db: database.db,
        provider: options.ai.provider,
        models: options.ai.models,
        prices: options.ai.prices,
        promptsDir: PROMPTS_DIR,
        cancelPollMs: options.ai.cancelPollMs,
        ...(options.ai.transcriber ? { transcriber: options.ai.transcriber } : {}),
        ...(options.ai.backgroundServiceTier
          ? { backgroundServiceTier: options.ai.backgroundServiceTier }
          : {}),
        // Same transaction as the run row: the job exists only if the run does.
        enqueue: async (scope, payload) => {
          await boss.send(JOBS.aiWorkflowRun, payload, { db: fromDrizzle(scope.tx, sql) });
        },
      })
    : null;
  // The OCR fallback runs only when AI is configured (spec 04 Req 15.4).
  const cvDeps = {
    ...deps,
    ocr: ai
      ? (workspace: WorkspaceContext, documentId: string, pages: readonly string[]) =>
          ocrDocument(ai.runner, workspace, documentId, pages)
      : null,
  };
  // includeMetadata: the handler needs the job's real retryLimit to know its last attempt.
  await boss.work(JOBS.cvExtract, { includeMetadata: true }, async (jobs) => {
    const results = [];
    for (const job of jobs) results.push(await processCvExtract(cvDeps, job));
    return results;
  });
  await boss.work(JOBS.cvExtractFailed, async (jobs) => {
    const results = [];
    for (const job of jobs) results.push(await processCvExtractFailed(deps, job));
    return results;
  });
  // Spec 06 daily sweeps (UTC). pg-boss sends each once per schedule across workers.
  await boss.schedule(JOBS.practicePurge, "15 3 * * *", {});
  await boss.schedule(JOBS.termCachePurge, "25 3 * * *", {});
  await boss.schedule(JOBS.sessionSweep, "*/5 * * * *", {});
  await boss.schedule(JOBS.recordingRetention, "35 3 * * *", {});
  await boss.schedule(JOBS.transcriptRetention, "45 3 * * *", {});
  const enqueueFinalize = async (workspaceId: string, sessionId: string) => {
    await boss.send(JOBS.sessionFinalize, { workspaceId, sessionId });
  };
  // Spec 03 D15: only with AI on; otherwise completed sessions simply have no analysis yet.
  const startAssessment = async (workspaceId: string, sessionId: string) => {
    await boss.send(JOBS.assessmentStart, { workspaceId, sessionId });
  };
  // ADR-032: with a transcription model, a completed session first gets its final transcript
  // (that job then starts the analysis). One job per session at a time (singletonKey).
  const enqueueAssessment = options.ai
    ? options.ai.transcriber
      ? async (workspaceId: string, sessionId: string) => {
          await boss.send(
            JOBS.transcriptFinal,
            { workspaceId, sessionId },
            { singletonKey: `transcript.final:${sessionId}` },
          );
        }
      : startAssessment
    : undefined;
  const sessionDeps = { db: database.db, storage, logger, enqueueFinalize, enqueueAssessment };
  await boss.work(JOBS.mediaFinalize, async (jobs) => {
    const results = [];
    for (const job of jobs) results.push(await processMediaFinalize(sessionDeps, job));
    return results;
  });
  await boss.work(JOBS.sessionFinalize, async (jobs) => {
    const results = [];
    for (const job of jobs) results.push(await processSessionFinalize(sessionDeps, job));
    return results;
  });
  await boss.work(JOBS.sessionSweep, async (jobs) => {
    const results = [];
    for (const _ of jobs) results.push(await processSessionSweep(sessionDeps));
    return results;
  });
  await boss.work(JOBS.practicePurge, async (jobs) => {
    const results = [];
    for (const _ of jobs) results.push(await processPracticePurge({ db: database.db, logger }));
    return results;
  });
  await boss.work(JOBS.termCachePurge, async (jobs) => {
    const results = [];
    for (const _ of jobs) results.push(await processTermCachePurge({ db: database.db, logger }));
    return results;
  });
  await boss.work(JOBS.recordingRetention, async (jobs) => {
    const results = [];
    for (const _ of jobs)
      results.push(await processRecordingRetention({ db: database.db, storage, logger }));
    return results;
  });
  await boss.work(JOBS.transcriptRetention, async (jobs) => {
    const results = [];
    for (const _ of jobs)
      results.push(await processTranscriptRetention({ db: database.db, logger }));
    return results;
  });
  await boss.work(JOBS.candidateFilesDelete, async (jobs) => {
    const results = [];
    for (const job of jobs) results.push(await processCandidateFilesDelete(deps, job));
    return results;
  });
  if (ai) {
    const aiDeps = { db: database.db, ai, logger };
    await boss.work(JOBS.aiWorkflowRun, async (jobs) => {
      const results = [];
      for (const job of jobs) results.push(await processWorkflowRun(aiDeps, job));
      return results;
    });
    await boss.work(JOBS.aiWorkflowRunFailed, async (jobs) => {
      const results = [];
      for (const job of jobs) results.push(await processWorkflowRunFailed(aiDeps, job));
      return results;
    });
    await boss.work(JOBS.cvParse, { includeMetadata: true }, async (jobs) => {
      const results = [];
      for (const job of jobs) results.push(await processCvParse(aiDeps, job));
      return results;
    });
    await boss.work(JOBS.interviewPrepStart, { includeMetadata: true }, async (jobs) => {
      const results = [];
      for (const job of jobs) results.push(await processInterviewPrepStart(aiDeps, job));
      return results;
    });
    const transcriptDeps = {
      db: database.db,
      storage,
      logger,
      ai,
      ffmpeg: options.ffmpeg,
      enqueueAssessment: startAssessment,
    };
    await boss.work(JOBS.transcriptFinal, async (jobs) => {
      const results = [];
      for (const job of jobs) results.push(await processTranscriptFinal(transcriptDeps, job));
      return results;
    });
    await boss.work(JOBS.assessmentStart, { includeMetadata: true }, async (jobs) => {
      const results = [];
      for (const job of jobs) results.push(await processAssessmentStart(aiDeps, job));
      return results;
    });
  } else {
    // No AI configured: `cv.parse`, `interview.prep.start` and workflow jobs wait in their
    // queues (see JOB_QUEUE_OPTIONS); the web app doesn't enqueue prep starts with AI off.
    logger.warn("AI is off (no OPENAI_API_KEY, or AI_DISABLED=1): AI jobs will wait");
  }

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
