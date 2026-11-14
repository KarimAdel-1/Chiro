import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Loopback only: evals in tests use recorded fixtures, never a paid provider.
    setupFiles: ["@ii/shared/testing/no-network"],
    include: ["src/**/*.test.ts"],
  },
});
