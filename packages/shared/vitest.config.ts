import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Loopback only: no test may reach the network (spec 01, task 11.2).
    setupFiles: ["./src/testing/no-network.ts"],
  },
});
