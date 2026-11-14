import { defineConfig, devices } from "@playwright/test";

/**
 * E2E tests. Expects the web app on BASE_URL (default http://localhost:3000) and the worker,
 * with a migrated database, object storage with its bucket, EMAIL_PROVIDER=outbox and AI off.
 * CI starts them; locally run `pnpm dev:e2e` (web + worker, AI_DISABLED=1).
 * PW_CHANNEL=msedge uses the installed Edge instead of Playwright's Chromium (handy on Windows).
 *
 * `./e2e/warm-up.ts` compiles every route the specs use first (signed in), so these timeouts
 * measure the app, not `next dev`'s on-demand compiler.
 */
export default defineConfig({
  testDir: "./e2e",
  testMatch: /.*\.spec\.ts$/,
  globalSetup: "./e2e/warm-up.ts",
  // One dev server: parallel specs only compete for it.
  workers: 1,
  fullyParallel: false,
  // Total budget per test. The smoke flow (two users, email confirmation, ~15 navigations) takes
  // 1–2+ min on a slow dev machine. Real hangs are caught by the per-step limits below.
  timeout: 600_000,
  expect: { timeout: 30_000 },
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: process.env.BASE_URL ?? "http://localhost:3000",
    // Trace only on the CI retry: recording every run costs a lot on a slow disk.
    trace: "on-first-retry",
    navigationTimeout: 60_000,
    ...devices["Desktop Chrome"],
    ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
  },
});
