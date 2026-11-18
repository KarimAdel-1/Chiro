import { readFileSync } from "node:fs";
import { defineConfig } from "vitest/config";

/**
 * Spec 06 task 30: the paid latency run against the real providers. Not part of any test run:
 * `LATENCY_LIVE=1 pnpm --filter @ii/realtime latency:live` (owner approval first). Reads the
 * repo's `.env` for the provider key and model tiers; no no-network guard, unlike every other suite.
 */
const dotenv = Object.fromEntries(
  readFileSync(new URL("../../.env", import.meta.url), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);

export default defineConfig({
  test: {
    include: ["test/latency-live.run.ts"],
    env: dotenv,
    globalSetup: ["@ii/database/testing/global-setup"],
    testTimeout: 900_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
