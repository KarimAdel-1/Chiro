import { describe, expect, it } from "vitest";
import { getRealtimeEnv, sessionCheckTimeoutMs } from "../src/env";

const base = {
  APP_URL: "http://localhost:3000",
  DATABASE_URL: "postgres://u:p@localhost:5433/db",
  BETTER_AUTH_SECRET: "x".repeat(32),
  BETTER_AUTH_URL: "http://localhost:3000",
};

describe("realtime session-check timeout", () => {
  it("fails fast in production and waits for dev compiles in development", () => {
    expect(sessionCheckTimeoutMs(getRealtimeEnv({ ...base, NODE_ENV: "production" }))).toBe(3_000);
    expect(sessionCheckTimeoutMs(getRealtimeEnv({ ...base, NODE_ENV: "development" }))).toBe(
      30_000,
    );
  });

  it("uses an explicit value when set", () => {
    const env = getRealtimeEnv({
      ...base,
      NODE_ENV: "production",
      REALTIME_SESSION_CHECK_TIMEOUT_MS: "5000",
    });
    expect(sessionCheckTimeoutMs(env)).toBe(5_000);
  });

  it("rejects out-of-range values without echoing them", () => {
    expect(() => getRealtimeEnv({ ...base, REALTIME_SESSION_CHECK_TIMEOUT_MS: "999999" })).toThrow(
      /REALTIME_SESSION_CHECK_TIMEOUT_MS: invalid/,
    );
  });
});
