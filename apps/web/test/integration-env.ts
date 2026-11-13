import type {} from "@ii/database/testing/global-setup";
import type {} from "@ii/storage/testing/global-setup";
import { inject } from "vitest";

/**
 * Integration-test environment: real PostgreSQL (embedded, migrated by the global setup), a
 * real S3 server when one is available (SeaweedFS, for CV uploads) and the test-only
 * AuthService. Values here are local test placeholders, not secrets.
 */
const db = inject("db");
const storage = inject("storage");

Object.assign(process.env, {
  NODE_ENV: "test",
  APP_URL: "http://localhost:3000",
  DATABASE_URL: db.appUrl,
  BETTER_AUTH_SECRET: "test-only-secret-that-is-at-least-32-chars",
  BETTER_AUTH_URL: "http://localhost:3000",
  OBJECT_STORAGE_ENDPOINT: storage?.endpoint ?? "http://localhost:8333",
  OBJECT_STORAGE_REGION: storage?.region ?? "us-east-1",
  OBJECT_STORAGE_BUCKET: storage?.bucket ?? "test",
  OBJECT_STORAGE_ACCESS_KEY_ID: storage?.accessKeyId ?? "test",
  OBJECT_STORAGE_SECRET_ACCESS_KEY: storage?.secretAccessKey ?? "test",
  LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? "silent",
});
