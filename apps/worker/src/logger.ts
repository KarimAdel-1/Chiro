import pino, { type Logger } from "pino";

/**
 * Structured JSON logs with redaction (ADR-010). Job handlers must still never log job payloads,
 * CV text, transcripts or prompts: log job names, IDs and safe error codes only.
 */
const REDACT = [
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
  "*.connectionString",
];

export function createLogger(options: { level?: string; nodeEnv?: string } = {}): Logger {
  return pino({
    level: options.level ?? "info",
    base: { service: "worker" },
    redact: {
      paths: options.nodeEnv === "production" ? [...REDACT, "email", "*.email"] : REDACT,
      censor: "[redacted]",
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
