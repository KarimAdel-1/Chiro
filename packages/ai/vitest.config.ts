import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Loopback only: no test may reach the network, so no test can call a paid provider.
    setupFiles: ["@ii/shared/testing/no-network"],
    include: ["src/**/*.test.ts"],
    exclude: ["src/**/*.int.test.ts", "**/node_modules/**"],
  },
});
