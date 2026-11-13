// Hook: when a migration changes, run the RLS and tenant-isolation integration tests.
// These start a throwaway embedded PostgreSQL (or use TEST_SUPERUSER_DATABASE_URL).
import { changedFile, readPayload, run } from "./lib.mjs";

const file = changedFile(readPayload());
if (file && !/^packages\/database\/drizzle\/.+\.(sql|json)$/.test(file)) process.exit(0);

console.log(`[hook] migration ${file || "(manual run)"} changed → RLS + tenant-isolation tests`);
let code = run("pnpm", ["--filter", "@ii/database", "test:integration"]);
if (code === 0) {
  code = run("pnpm", [
    "--filter",
    "@ii/web",
    "exec",
    "vitest",
    "run",
    "-c",
    "vitest.integration.config.ts",
    "test/isolation.int.test.ts",
  ]);
}
console.log(
  code === 0
    ? "[hook] RLS and isolation tests passed."
    : `[hook] isolation tests FAILED (exit ${code}).`,
);
process.exit(code === 0 ? 0 : 1);
