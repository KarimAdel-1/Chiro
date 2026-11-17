import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Loopback only: no test may reach the network (spec 01, task 11.2).
    setupFiles: ["@ii/shared/testing/no-network"],
    include: ["test/**/*.test.ts"],
    exclude: ["test/e2e/**", "**/node_modules/**"],
  },
});
