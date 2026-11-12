import { loadEnv, realtimeEnv } from "@ii/validation";
import type { z } from "zod";

export type RealtimeEnv = z.infer<typeof realtimeEnv>;

/** Validated realtime environment. Throws an EnvError naming missing variables only. */
export function getRealtimeEnv(source?: Record<string, string | undefined>): RealtimeEnv {
  return loadEnv(realtimeEnv, source);
}

/**
 * Session-check timeout. Production fails fast (3 s). Development waits longer (30 s), because
 * `next dev` compiles `/api/v1/me` on its first request, which can take well over 3 s.
 * Either way a timeout refuses the socket (fail closed).
 */
export function sessionCheckTimeoutMs(
  env: Pick<RealtimeEnv, "NODE_ENV" | "REALTIME_SESSION_CHECK_TIMEOUT_MS">,
): number {
  return env.REALTIME_SESSION_CHECK_TIMEOUT_MS ?? (env.NODE_ENV === "production" ? 3_000 : 30_000);
}
