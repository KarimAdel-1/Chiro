import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      // `server-only` throws outside React Server Components; tests run server code directly.
      "server-only": fileURLToPath(new URL("./test/empty-module.ts", import.meta.url)),
    },
  },
  test: {
    // Loopback only: no test may reach the network (spec 01, task 11.2).
    // Component tests opt into jsdom per file (`// @vitest-environment jsdom`).
    setupFiles: ["@ii/shared/testing/no-network", "./test/dom-setup.ts"],
    include: ["src/**/*.test.ts", "src/**/*.test.tsx", "test/**/*.test.ts"],
    exclude: ["**/*.int.test.ts", "**/node_modules/**"],
    // Some tests import heavy server modules on first use; allow for a busy machine.
    testTimeout: 20_000,
  },
});
