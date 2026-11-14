import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    setupFiles: ["@ii/shared/testing/no-network"],
    include: ["src/**/*.int.test.ts"],
    globalSetup: ["@ii/database/testing/global-setup"],
    testTimeout: 30_000,
    hookTimeout: 150_000,
    fileParallelism: false,
  },
});
