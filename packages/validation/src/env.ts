import { z } from "zod";

/**
 * Environment validation (Requirement 2). Each app composes the pieces it needs
 * and calls `loadEnv` at startup. Errors list variable NAMES only, never values.
 */

const url = z.url();
const nonEmpty = z.string().min(1);
const port = z.coerce.number().int().min(1).max(65535);

export const baseEnv = z.object({
  NODE_ENV: z.enum(["development", "test", "production"]).default("development"),
});

export const databaseEnv = z.object({
  DATABASE_URL: url,
});

export const migrationEnv = z.object({
  DATABASE_MIGRATION_URL: url,
});

export const storageEnv = z.object({
  OBJECT_STORAGE_ENDPOINT: url,
  OBJECT_STORAGE_REGION: nonEmpty,
  OBJECT_STORAGE_BUCKET: nonEmpty,
  OBJECT_STORAGE_ACCESS_KEY_ID: nonEmpty,
  OBJECT_STORAGE_SECRET_ACCESS_KEY: nonEmpty,
});

export const authEnv = z.object({
  BETTER_AUTH_SECRET: z.string().min(32, "must be at least 32 characters"),
  BETTER_AUTH_URL: url,
});

/** AI gateway (ADR-006). Model names are configuration, never hard-coded. */
export const aiEnv = z.object({
  OPENAI_API_KEY: nonEmpty,
  LLM_MODEL_FAST: nonEmpty,
  LLM_MODEL_BALANCED: nonEmpty,
  LLM_MODEL_ADVANCED: nonEmpty,
  LLM_MODEL_SMALL: nonEmpty,
  LLM_MODEL_EMBEDDING: nonEmpty,
  STT_MODEL_REALTIME: nonEmpty,
  STT_MODEL_BATCH: nonEmpty,
});

/**
 * AI in the web app and the worker (spec 04 tasks 11–12). Optional: without a key, AI features
 * are off (the web hides them; the worker leaves AI jobs waiting). Model names are read and
 * validated by @ii/ai's `loadModelConfig` at worker startup.
 */
export const aiOptionalEnv = z.object({
  OPENAI_API_KEY: z.string().optional(),
  /** "1" turns AI off even with a key (E2E runs: tests never call paid providers). */
  AI_DISABLED: z.literal("1").optional(),
});

/** Whether AI features run in this process: a key is set and AI isn't switched off. */
export function aiConfigured(env: { OPENAI_API_KEY?: string; AI_DISABLED?: "1" }): boolean {
  return Boolean(env.OPENAI_API_KEY) && env.AI_DISABLED !== "1";
}

/** Observability (ADR-010). All optional: when unset, exporters are disabled. */
export const observabilityEnv = z.object({
  LANGFUSE_BASE_URL: url.optional(),
  LANGFUSE_PUBLIC_KEY: z.string().optional(),
  LANGFUSE_SECRET_KEY: z.string().optional(),
  OTEL_EXPORTER_OTLP_ENDPOINT: url.optional(),
  SENTRY_DSN: z.string().optional(),
  LOG_LEVEL: z.enum(["fatal", "error", "warn", "info", "debug", "trace", "silent"]).default("info"),
});

/**
 * Email (verification, password reset, invitations). `resend` = Resend HTTP API, chosen because
 * home/office connections often block outbound SMTP. `outbox` = files on disk for local
 * development, never allowed in production.
 */
export const emailEnv = z.object({
  EMAIL_PROVIDER: z.enum(["outbox", "resend"]).default("outbox"),
  EMAIL_FROM: z.string().min(3).optional(),
  RESEND_API_KEY: z.string().optional(),
  OUTBOX_DIR: z.string().optional(),
});

export const webEnv = baseEnv
  .extend({ APP_URL: url })
  .extend(databaseEnv.shape)
  .extend(authEnv.shape)
  .extend(storageEnv.shape)
  .extend(aiOptionalEnv.shape)
  .extend(emailEnv.shape)
  .extend(observabilityEnv.shape)
  .superRefine((env, ctx) => {
    if (env.EMAIL_PROVIDER === "resend") {
      if (!env.RESEND_API_KEY)
        ctx.addIssue({ code: "custom", path: ["RESEND_API_KEY"], message: "required" });
      if (!env.EMAIL_FROM)
        ctx.addIssue({ code: "custom", path: ["EMAIL_FROM"], message: "required" });
    }
    if (env.NODE_ENV === "production" && env.EMAIL_PROVIDER === "outbox") {
      ctx.addIssue({
        code: "custom",
        path: ["EMAIL_PROVIDER"],
        message: "outbox is for development only",
      });
    }
  });

export const workerEnv = baseEnv
  .extend({ WORKER_HEALTH_PORT: port.default(4100) })
  .extend(databaseEnv.shape)
  // CV extraction reads uploaded files (spec 04 task 7.4).
  .extend(storageEnv.shape)
  .extend(aiOptionalEnv.shape)
  .extend(observabilityEnv.shape);

export const realtimeEnv = baseEnv
  .extend({
    REALTIME_PORT: port.default(4200),
    APP_URL: url,
    /** How long a socket upgrade waits for the web app's session check. Fails closed on timeout. */
    REALTIME_SESSION_CHECK_TIMEOUT_MS: z.coerce.number().int().min(100).max(60_000).optional(),
  })
  .extend(databaseEnv.shape)
  .extend(authEnv.shape)
  .extend(observabilityEnv.shape);

export class EnvError extends Error {
  readonly issues: { name: string; problem: string }[];

  constructor(issues: { name: string; problem: string }[]) {
    super(
      `Invalid environment configuration:\n` +
        issues.map((i) => `  - ${i.name}: ${i.problem}`).join("\n"),
    );
    this.name = "EnvError";
    this.issues = issues;
  }
}

/**
 * Parse `source` (defaults to process.env) with `schema`.
 * Throws EnvError whose message contains only variable names and generic problems.
 */
export function loadEnv<S extends z.ZodType>(
  schema: S,
  source: Record<string, string | undefined> = process.env,
): z.infer<S> {
  // `KEY=` in a .env file means "not set": treat empty strings as undefined so optional
  // variables can be left blank in .env.example.
  const cleaned = Object.fromEntries(
    Object.entries(source).filter(([, v]) => v !== undefined && v !== ""),
  );
  const result = schema.safeParse(cleaned);
  if (result.success) return result.data;

  const issues = result.error.issues.map((issue) => ({
    name: issue.path.join(".") || "(root)",
    // Generic, value-free descriptions only.
    // Custom issues carry our own value-free messages; built-in ones get a generic word.
    problem:
      issue.code === "custom"
        ? issue.message
        : issue.code === "invalid_type" && issue.input === undefined
          ? "missing"
          : "invalid",
  }));
  throw new EnvError(issues);
}
