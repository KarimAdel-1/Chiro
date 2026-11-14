import { describe, expect, it } from "vitest";
import { aiConfigured, EnvError, loadEnv, webEnv, workerEnv } from "./env";

const SECRET_LOOKING = "postgres://user:SuperSecretPassw0rd@db.example.com:5432/app";
const STORAGE = {
  OBJECT_STORAGE_ENDPOINT: "http://localhost:8333",
  OBJECT_STORAGE_REGION: "us-east-1",
  OBJECT_STORAGE_BUCKET: "b",
  OBJECT_STORAGE_ACCESS_KEY_ID: "k",
  OBJECT_STORAGE_SECRET_ACCESS_KEY: "s",
};

describe("loadEnv", () => {
  it("parses a valid environment and applies defaults", () => {
    const env = loadEnv(workerEnv, { NODE_ENV: "test", DATABASE_URL: SECRET_LOOKING, ...STORAGE });
    expect(env.WORKER_HEALTH_PORT).toBe(4100);
    expect(env.NODE_ENV).toBe("test");
    expect(env.LOG_LEVEL).toBe("info");
  });

  it("turns AI on only with a key and without AI_DISABLED=1", () => {
    const base = { DATABASE_URL: SECRET_LOOKING, ...STORAGE };
    expect(aiConfigured(loadEnv(workerEnv, base))).toBe(false);
    expect(aiConfigured(loadEnv(workerEnv, { ...base, OPENAI_API_KEY: "" }))).toBe(false);
    expect(aiConfigured(loadEnv(workerEnv, { ...base, OPENAI_API_KEY: "k" }))).toBe(true);
    expect(
      aiConfigured(loadEnv(workerEnv, { ...base, OPENAI_API_KEY: "k", AI_DISABLED: "1" })),
    ).toBe(false);
    expect(() => loadEnv(workerEnv, { ...base, AI_DISABLED: "yes" })).toThrow(/AI_DISABLED/);
  });

  it("requires storage settings for the worker (CV extraction)", () => {
    expect(() => loadEnv(workerEnv, { DATABASE_URL: SECRET_LOOKING })).toThrow(
      /OBJECT_STORAGE_ENDPOINT: missing/,
    );
  });

  it("reports missing variables by name only", () => {
    try {
      loadEnv(webEnv, { DATABASE_URL: SECRET_LOOKING });
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(EnvError);
      const err = e as EnvError;
      expect(err.issues).toContainEqual({ name: "BETTER_AUTH_SECRET", problem: "missing" });
      expect(err.issues).toContainEqual({ name: "APP_URL", problem: "missing" });
      expect(err.message).not.toContain("SuperSecretPassw0rd");
    }
  });

  it("never prints the value of an invalid variable", () => {
    try {
      loadEnv(workerEnv, { DATABASE_URL: "not a url SuperSecretPassw0rd" });
      expect.unreachable();
    } catch (e) {
      const err = e as EnvError;
      expect(err.issues).toContainEqual({ name: "DATABASE_URL", problem: "invalid" });
      expect(err.message).not.toContain("SuperSecretPassw0rd");
    }
  });

  it("treats empty values as unset", () => {
    const env = loadEnv(workerEnv, {
      DATABASE_URL: SECRET_LOOKING,
      ...STORAGE,
      LANGFUSE_BASE_URL: "",
      SENTRY_DSN: "",
    });
    expect(env.LANGFUSE_BASE_URL).toBeUndefined();
    expect(() => loadEnv(workerEnv, { DATABASE_URL: "" })).toThrow(EnvError);
  });

  it("rejects a short auth secret without echoing it", () => {
    try {
      loadEnv(webEnv, {
        APP_URL: "http://localhost:3000",
        DATABASE_URL: SECRET_LOOKING,
        BETTER_AUTH_SECRET: "tooShortSecretValue",
        BETTER_AUTH_URL: "http://localhost:3000",
        OBJECT_STORAGE_ENDPOINT: "http://localhost:8333",
        OBJECT_STORAGE_REGION: "us-east-1",
        OBJECT_STORAGE_BUCKET: "b",
        OBJECT_STORAGE_ACCESS_KEY_ID: "k",
        OBJECT_STORAGE_SECRET_ACCESS_KEY: "s",
      });
      expect.unreachable();
    } catch (e) {
      const err = e as EnvError;
      expect(err.issues).toContainEqual({ name: "BETTER_AUTH_SECRET", problem: "invalid" });
      expect(err.message).not.toContain("tooShortSecretValue");
    }
  });

  describe("web email settings", () => {
    const base = {
      APP_URL: "http://localhost:3000",
      DATABASE_URL: SECRET_LOOKING,
      BETTER_AUTH_SECRET: "x".repeat(32),
      BETTER_AUTH_URL: "http://localhost:3000",
      OBJECT_STORAGE_ENDPOINT: "http://localhost:8333",
      OBJECT_STORAGE_REGION: "us-east-1",
      OBJECT_STORAGE_BUCKET: "b",
      OBJECT_STORAGE_ACCESS_KEY_ID: "k",
      OBJECT_STORAGE_SECRET_ACCESS_KEY: "s",
    };

    it("defaults to the local outbox in development", () => {
      expect(loadEnv(webEnv, base).EMAIL_PROVIDER).toBe("outbox");
    });

    it("requires a key and sender for Resend", () => {
      expect(() => loadEnv(webEnv, { ...base, EMAIL_PROVIDER: "resend" })).toThrow(
        /RESEND_API_KEY: required[\s\S]*EMAIL_FROM: required/,
      );
    });

    it("refuses the outbox in production", () => {
      expect(() => loadEnv(webEnv, { ...base, NODE_ENV: "production" })).toThrow(
        /EMAIL_PROVIDER: outbox is for development only/,
      );
    });
  });
});
