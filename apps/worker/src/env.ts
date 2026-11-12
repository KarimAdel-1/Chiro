import { loadEnv, workerEnv } from "@ii/validation";
import type { z } from "zod";

export type WorkerEnv = z.infer<typeof workerEnv>;

/** Validated worker environment. Throws an EnvError naming missing variables only. */
export function getWorkerEnv(source?: Record<string, string | undefined>): WorkerEnv {
  return loadEnv(workerEnv, source);
}
