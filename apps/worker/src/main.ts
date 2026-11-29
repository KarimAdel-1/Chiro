import {
  createFakeLiveProvider,
  loadModelConfig,
  ModelConfigError,
  OpenAiFileTranscriber,
  OpenAiProvider,
  startTracing,
  type ModelConfig,
} from "@ii/ai";

const FAKE_MODELS: ModelConfig = {
  fast: { model: "gpt-6-luna", fallback: null },
  balanced: { model: "gpt-6-luna", fallback: null },
  advanced: { model: "gpt-6-luna", fallback: null },
  small: { model: "gpt-5-nano", fallback: null },
  embedding: { model: "text-embedding-3-small", fallback: null },
};
import { aiConfigured, EnvError } from "@ii/validation";
import { getWorkerEnv } from "./env";
import { createLogger } from "./logger";
import { startWorker } from "./worker";

let env;
try {
  env = getWorkerEnv();
} catch (e) {
  // EnvError lists variable names only, never values.
  console.error(e instanceof EnvError ? e.message : "Invalid environment configuration.");
  process.exit(1);
}

const logger = createLogger({ level: env.LOG_LEVEL, nodeEnv: env.NODE_ENV });

// AI is optional: with a key, the model config must be complete and priced, or startup fails.
let ai: Parameters<typeof startWorker>[0]["ai"];
if (env.AI_FAKE === "1") {
  // Fake-provider mode (spec 06 D25): fixture-driven answers, no network, refused in production.
  ai = { provider: createFakeLiveProvider(), models: FAKE_MODELS };
} else if (aiConfigured(env) && env.OPENAI_API_KEY) {
  try {
    ai = {
      provider: new OpenAiProvider({ apiKey: env.OPENAI_API_KEY }),
      models: loadModelConfig(process.env),
      ...(env.LLM_BACKGROUND_SERVICE_TIER
        ? { backgroundServiceTier: env.LLM_BACKGROUND_SERVICE_TIER }
        : {}),
      // ADR-032: the final transcript from the recording, when a file model is set.
      ...(env.STT_MODEL_BATCH
        ? {
            transcriber: {
              provider: new OpenAiFileTranscriber({ apiKey: env.OPENAI_API_KEY }),
              model: env.STT_MODEL_BATCH,
            },
          }
        : {}),
    };
  } catch (e) {
    console.error(e instanceof ModelConfigError ? e.message : "Invalid AI model configuration.");
    process.exit(1);
  }
}
const tracing = startTracing({ serviceName: "kiviro-worker", env });

const worker = await startWorker({
  ai,
  databaseUrl: env.DATABASE_URL,
  storage: {
    endpoint: env.OBJECT_STORAGE_ENDPOINT,
    region: env.OBJECT_STORAGE_REGION,
    bucket: env.OBJECT_STORAGE_BUCKET,
    accessKeyId: env.OBJECT_STORAGE_ACCESS_KEY_ID,
    secretAccessKey: env.OBJECT_STORAGE_SECRET_ACCESS_KEY,
  },
  healthPort: env.WORKER_HEALTH_PORT,
  logger,
  ffmpeg: env.FFMPEG_PATH,
});

const shutdown = async () => {
  await worker.stop();
  await tracing.shutdown();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
