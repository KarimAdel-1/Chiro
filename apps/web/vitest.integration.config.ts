import { fileURLToPath } from "node:url";
import { defineConfig } from "vitest/config";

export default defineConfig({
  resolve: {
    alias: {
      "@": fileURLToPath(new URL("./src", import.meta.url)),
      "server-only": fileURLToPath(new URL("./test/empty-module.ts", import.meta.url)),
    },
  },
  test: {
    include: ["src/**/*.int.test.ts", "test/**/*.int.test.ts"],
    globalSetup: ["@ii/database/testing/global-setup", "@ii/storage/testing/global-setup"],
    setupFiles: ["@ii/shared/testing/no-network", "./test/integration-env.ts"],
    testTimeout: 30_000,
    hookTimeout: 120_000,
    fileParallelism: false,
  },
});
