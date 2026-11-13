// Hook: after a TypeScript file in a workspace package is saved, run that package's unit tests.
// Integration tests are left to the migration hook and CI (they start a database).
import { changedFile, owningPackage, readPayload, run } from "./lib.mjs";

const file = changedFile(readPayload());
if (!/\.(ts|tsx)$/.test(file)) process.exit(0);

const pkg = owningPackage(file);
if (!pkg) {
  console.log(`[hook] ${file}: not inside a workspace package, no tests to run.`);
  process.exit(0);
}

console.log(`[hook] ${file} changed → pnpm --filter ${pkg} test`);
const code = run("pnpm", ["--filter", pkg, "test"]);
console.log(
  code === 0
    ? `[hook] ${pkg}: unit tests passed.`
    : `[hook] ${pkg}: unit tests FAILED (exit ${code}).`,
);
process.exit(code === 0 ? 0 : 1);
