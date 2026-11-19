import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { join } from "node:path";
import { fixturesContext, liveContext } from "./context";
import { compare, loadDataset, renderReport, runSuite, toBaseline } from "./runner";
import { SUITES } from "./suites";
import type { Baseline } from "./types";

/**
 * `pnpm eval [--fixtures] [--suite <id>] [--update-baseline]` (`--language <code>`: as for a role
 *   interviewed in that language, ADR-029; never with --update-baseline)
 * `pnpm eval --live --budget <usd> [--suite <id>]`  (paid: on demand only, never in CI)
 *
 * Writes `evals/reports/latest.md` and exits 1 if any suite misses a threshold or falls below its
 * baseline. Baselines live in `evals/baselines/<suite>.<mode>.json` and are committed.
 */

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const args = process.argv.slice(2);
const flag = (name: string) => args.includes(name);
const value = (name: string) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};

const live = flag("--live");
if (live && flag("--fixtures")) {
  console.error("Choose --fixtures or --live, not both.");
  process.exit(2);
}
const only = value("--suite");
const suites = SUITES.filter((s) => !only || s.id === only);
if (suites.length === 0) {
  console.error(`No suite called ${only}.`);
  process.exit(2);
}

const results = [];
/** Live runs: what each suite cost, from its budget. */
const spend: [string, number][] = [];
for (const suite of suites) {
  // A fresh context per suite keeps fixture queues and budgets separate.
  const { ctx, model } = live
    ? liveContext(process.env, Number(value("--budget")))
    : fixturesContext();
  const language = value("--language");
  if (language) ctx.language = language;
  const cases = await loadDataset(suite, join(ROOT, "datasets"));
  const result = await runSuite(suite, cases, ctx, model);
  const baselinePath = join(ROOT, "baselines", `${suite.id}.${ctx.mode}.json`);
  const baseline = await readFile(baselinePath, "utf8").then(
    (t) => JSON.parse(t) as Baseline,
    () => null,
  );
  const comparison = compare(result, suite.thresholds, baseline);
  if (flag("--update-baseline") && !language) {
    if (!comparison.rows.every((r) => r.threshold === null || r.value >= r.threshold)) {
      console.error(`${suite.id}: not updating the baseline, a threshold is missed.`);
    } else {
      await mkdir(join(ROOT, "baselines"), { recursive: true });
      await writeFile(baselinePath, JSON.stringify(toBaseline(result), null, 2) + "\n");
      process.stdout.write(`${suite.id}: baseline updated.\n`);
    }
  }
  results.push({ result, comparison });
  if (ctx.mode === "live") spend.push([suite.id, ctx.budget.spentMicros]);
}

let report = renderReport(results);
if (spend.length) {
  const usd = (m: number) => `$${(m / 1_000_000).toFixed(4)}`;
  const total = spend.reduce((n, [, m]) => n + m, 0);
  const lines = spend.map(([id, m]) => `- ${id}: ${usd(m)}`).join("\n");
  report += `\n## Spend\n\n${lines}\n- Total: ${usd(total)}\n`;
}
await mkdir(join(ROOT, "reports"), { recursive: true });
await writeFile(join(ROOT, "reports", "latest.md"), report);
process.stdout.write(`${report}\n`);
process.exit(results.every((r) => r.comparison.passed) ? 0 : 1);
