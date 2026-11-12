import pino, { type Logger } from "pino";

/**
 * Structured JSON logs with redaction (ADR-010). Never log message bodies: transcript text is
 * candidate content. Log message types, session IDs and safe error codes only.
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
  'headers["set-cookie"]',
];

export function createLogger(options: { level?: string; nodeEnv?: string } = {}): Logger {
  return pino({
    level: options.level ?? "info",
    base: { service: "realtime" },
    redact: {
      paths: options.nodeEnv === "production" ? [...REDACT, "email", "*.email"] : REDACT,
      censor: "[redacted]",
    },
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}
