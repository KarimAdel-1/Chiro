import { ProviderError, type ProviderErrorKind } from "../providers/types";

/**
 * Retry classification and backoff (spec 02 Req 1.4–1.5, ai-sdk.md "errors → gateway retry
 * classification"). Only errors that can recover are retried; invalid requests never are.
 */

const RETRYABLE: ReadonlySet<ProviderErrorKind> = new Set([
  "rate_limit",
  "timeout",
  "server",
  "connection",
]);

export function isRetryable(err: unknown): err is ProviderError {
  return err instanceof ProviderError && RETRYABLE.has(err.kind);
}

export type BackoffOptions = { baseMs: number; maxMs: number };
export const DEFAULT_BACKOFF: BackoffOptions = { baseMs: 500, maxMs: 8_000 };

/**
 * Exponential backoff with full jitter: a random delay in [0, min(max, base·2^(attempt−1))].
 * `attempt` is the attempt that just failed (1-based); `random` is injectable for tests.
 */
export function backoffMs(
  attempt: number,
  opts: BackoffOptions = DEFAULT_BACKOFF,
  random = Math.random,
): number {
  const cap = Math.min(opts.maxMs, opts.baseMs * 2 ** Math.max(0, attempt - 1));
  return Math.floor(random() * cap);
}

/** Sleep that ends early (rejecting) when `signal` aborts. */
export function sleep(ms: number, signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(signal.reason);
    const t = setTimeout(() => {
      signal.removeEventListener("abort", onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(t);
      reject(signal.reason);
    };
    signal.addEventListener("abort", onAbort, { once: true });
  });
}
