import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Loopback only: no test may reach the network (spec 01, task 11.2).
    setupFiles: ["@ii/shared/testing/no-network"],
    include: ["src/**/*.int.test.ts", "test/**/*.int.test.ts"],
    globalSetup: ["@ii/database/testing/global-setup"],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
