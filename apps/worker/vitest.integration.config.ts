import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Loopback only: no test may reach the network (spec 01, task 11.2).
    setupFiles: ["@ii/shared/testing/no-network"],
    include: ["src/**/*.int.test.ts", "test/**/*.int.test.ts"],
    // Real PostgreSQL and a real S3 server (SeaweedFS) for CV extraction (spec 04 task 7.5).
    globalSetup: ["@ii/database/testing/global-setup", "@ii/storage/testing/global-setup"],
    testTimeout: 30_000,
    hookTimeout: 150_000,
    fileParallelism: false,
  },
});
