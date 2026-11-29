import { ModelConfigError } from "@ii/ai";
import { createDatabase } from "@ii/database";
import { EnvError } from "@ii/validation";
import { createRealtimeAi } from "./ai";
import { getRealtimeEnv, sessionCheckTimeoutMs } from "./env";
import { createLogger } from "./logger";
import { startRealtime } from "./server";
import { WebSessionVerifier } from "./session-verifier";

let env;
try {
  env = getRealtimeEnv();
} catch (e) {
  // EnvError lists variable names only, never values.
  console.error(e instanceof EnvError ? e.message : "Invalid environment configuration.");
  process.exit(1);
}

const logger = createLogger({ level: env.LOG_LEVEL, nodeEnv: env.NODE_ENV });
const database = createDatabase(env.DATABASE_URL, { max: 6 });
let ai: ReturnType<typeof createRealtimeAi>;
try {
  ai = createRealtimeAi(database.db, env);
} catch (e) {
  console.error(e instanceof ModelConfigError ? e.message : "Invalid AI model configuration.");
  process.exit(1);
}
const realtime = await startRealtime({
  database,
  live: {
    ai: ai.ai,
    aiMode: ai.mode,
    speechReady: ai.speechReady,
    turnGapMs: env.TURN_GAP_MS,
    fallbackMs: env.COPILOT_FALLBACK_MS,
    sessionBudgetUsd: env.COPILOT_SESSION_BUDGET_USD,
    serviceTier: env.LLM_LIVE_SERVICE_TIER,
  },
  port: env.REALTIME_PORT,
  appUrl: env.APP_URL,
  databaseUrl: env.DATABASE_URL,
  verifier: new WebSessionVerifier(
    env.REALTIME_SESSION_CHECK_URL ?? env.APP_URL,
    sessionCheckTimeoutMs(env),
  ),
  logger,
});

const shutdown = async () => {
  await realtime.stop();
  await database.close();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
