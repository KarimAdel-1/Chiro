// Hook: when a prompt file changes, run the AI evaluation fixtures (recorded responses only,
// never a paid provider). The eval harness arrives with spec 02 task 11; until then this says so.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { changedFile, readPayload, ROOT, run } from "./lib.mjs";

const file = changedFile(readPayload());
if (file && !file.startsWith("packages/ai/prompts/")) process.exit(0);

const scripts = JSON.parse(readFileSync(join(ROOT, "package.json"), "utf8")).scripts ?? {};
if (!scripts.eval) {
  console.log(
    `[hook] prompt ${file || "(manual run)"} changed, but there is no \`pnpm eval\` yet (spec 02 task 11). Skipped.`,
  );
  process.exit(0);
}

console.log(`[hook] prompt ${file} changed → pnpm eval --fixtures`);
const code = run("pnpm", ["eval", "--fixtures"]);
console.log(
  code === 0
    ? "[hook] evals passed."
    : `[hook] evals FAILED or fell below the baseline (exit ${code}).`,
);
process.exit(code === 0 ? 0 : 1);
