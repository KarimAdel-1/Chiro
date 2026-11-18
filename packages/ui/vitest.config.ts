import { defineConfig } from "vitest/config";

export default defineConfig({
  test: {
    // Component tests (spec 06 task 12.3): React in jsdom, no network.
    environment: "jsdom",
    setupFiles: ["./test/setup.ts"],
    include: ["src/**/*.test.tsx", "src/**/*.test.ts"],
  },
});
