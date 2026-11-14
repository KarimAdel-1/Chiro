import { loadModelConfig, ModelConfigError, OpenAiProvider, startTracing } from "@ii/ai";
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
if (aiConfigured(env) && env.OPENAI_API_KEY) {
  try {
    ai = {
      provider: new OpenAiProvider({ apiKey: env.OPENAI_API_KEY }),
      models: loadModelConfig(process.env),
    };
  } catch (e) {
    console.error(e instanceof ModelConfigError ? e.message : "Invalid AI model configuration.");
    process.exit(1);
  }
}
const tracing = startTracing({ serviceName: "kivra-worker", env });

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
});

const shutdown = async () => {
  await worker.stop();
  await tracing.shutdown();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
