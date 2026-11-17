import { defineConfig } from "@playwright/test";

/**
 * Electron smoke test (spec 06 task 22.5): the built app (`node build.mjs`) against a stubbed
 * API on loopback. No web app, database or provider is needed.
 */
export default defineConfig({
  testDir: "./test/e2e",
  testMatch: /.*\.spec\.ts$/,
  workers: 1,
  timeout: 120_000,
  expect: { timeout: 15_000 },
  reporter: "list",
});
