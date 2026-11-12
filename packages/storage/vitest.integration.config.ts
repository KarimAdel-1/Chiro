import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Loopback only: no test may reach the network (spec 01, task 11.2).
    setupFiles: ["@ii/shared/testing/no-network"],
    include: ["src/**/*.int.test.ts"],
    globalSetup: ["./src/testing/global-setup.ts"],
    testTimeout: 30_000,
    hookTimeout: 150_000,
    fileParallelism: false,
  },
});
