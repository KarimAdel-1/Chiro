import "server-only";
import pino, { type Logger } from "pino";

/**
 * Structured JSON logs (ADR-010). Redaction is a safety net: code must still never log request
 * bodies, prompts, transcripts, CV text, tokens or secrets.
 */
export const REDACT_PATHS = [
  "authorization",
  "cookie",
  "token",
  "password",
  "secret",
  "*.authorization",
  "*.cookie",
  "*.token",
  "*.password",
  "*.secret",
  'headers["set-cookie"]',
];

/** In production, emails are personal data and are redacted too (design.md "Error handling"). */
export function redactPathsFor(nodeEnv: string | undefined): string[] {
  return nodeEnv === "production" ? [...REDACT_PATHS, "email", "*.email"] : REDACT_PATHS;
}

/**
 * Errors are logged by name, code and constraint only. A failed query's message, stack and
 * `params` carry the bound values (CV text, notes, emails), and pg's `detail` can too, so none
 * of them are logged (engineering review 05.2).
 */
export function safeError(err: unknown): Record<string, unknown> {
  if (!err || typeof err !== "object") return { type: typeof err };
  const e = err as { name?: string; code?: unknown; constraint?: unknown; cause?: unknown };
  const cause = (e.cause && typeof e.cause === "object" ? e.cause : {}) as {
    code?: unknown;
    constraint?: unknown;
  };
  const out: Record<string, unknown> = { type: e.name ?? "Error" };
  const code = typeof e.code === "string" ? e.code : cause.code;
  const constraint = typeof e.constraint === "string" ? e.constraint : cause.constraint;
  if (typeof code === "string") out.code = code;
  if (typeof constraint === "string") out.constraint = constraint;
  // Other errors keep their message and stack for debugging; query errors never do.
  const message = (err as { message?: unknown }).message;
  const isQuery =
    "params" in e ||
    "query" in e ||
    (typeof message === "string" && message.startsWith("Failed query")) ||
    typeof code === "string"; // a pg error: its message and detail can quote values
  if (!isQuery) {
    if (typeof message === "string") out.message = message;
    const stack = (err as { stack?: unknown }).stack;
    if (typeof stack === "string") out.stack = stack;
  }
  return out;
}

const globalForLog = globalThis as typeof globalThis & { __iiLogger?: Logger };

export function getLogger(): Logger {
  globalForLog.__iiLogger ??= pino({
    level: process.env.LOG_LEVEL ?? "info",
    base: { service: "web" },
    redact: { paths: redactPathsFor(process.env.NODE_ENV), censor: "[redacted]" },
    timestamp: pino.stdTimeFunctions.isoTime,
    serializers: { err: safeError },
  });
  return globalForLog.__iiLogger;
}
