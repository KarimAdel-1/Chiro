/** Smoke-test job (Req 11.2). Real jobs are added per phase; each must be idempotent. */
export const SYSTEM_PING = "system.ping";

export type PingResult = { ok: true };

export function handlePing(): PingResult {
  return { ok: true };
}
