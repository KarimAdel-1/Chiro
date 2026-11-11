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

const globalForLog = globalThis as typeof globalThis & { __iiLogger?: Logger };

export function getLogger(): Logger {
  globalForLog.__iiLogger ??= pino({
    level: process.env.LOG_LEVEL ?? "info",
    base: { service: "web" },
    redact: { paths: redactPathsFor(process.env.NODE_ENV), censor: "[redacted]" },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
  return globalForLog.__iiLogger;
}
