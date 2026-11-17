import "server-only";
import { errors } from "@ii/shared";

/**
 * A fixed-window limiter in this process's memory (spec 06 design "Rules for every route":
 * `stt-token` 6 per session per minute). One web process serves the app (ADR-002), so memory is
 * enough; a second process would need a shared store.
 */
const windows = new Map<string, { start: number; count: number }>();

export function rateLimit(key: string, max: number, windowMs: number, now = Date.now()): void {
  const w = windows.get(key);
  if (!w || now - w.start >= windowMs) {
    windows.set(key, { start: now, count: 1 });
    if (windows.size > 10_000) {
      for (const [k, v] of windows) if (now - v.start >= windowMs) windows.delete(k);
    }
    return;
  }
  if (++w.count > max) throw errors.rateLimited(windowMs - (now - w.start));
}
