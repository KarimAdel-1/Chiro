import { EnvError } from "@ii/validation";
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
const realtime = await startRealtime({
  port: env.REALTIME_PORT,
  appUrl: env.APP_URL,
  databaseUrl: env.DATABASE_URL,
  verifier: new WebSessionVerifier(env.APP_URL, sessionCheckTimeoutMs(env)),
  logger,
});

const shutdown = async () => {
  await realtime.stop();
  process.exit(0);
};
process.on("SIGINT", shutdown);
process.on("SIGTERM", shutdown);
