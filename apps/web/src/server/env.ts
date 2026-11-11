import "server-only";
import { loadEnv, webEnv } from "@ii/validation";
import type { z } from "zod";

export type WebEnv = z.infer<typeof webEnv>;

let cached: WebEnv | undefined;

/** Validated web environment, parsed once. Throws an EnvError naming missing variables only. */
export function getEnv(): WebEnv {
  cached ??= loadEnv(webEnv);
  return cached;
}
