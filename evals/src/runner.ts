import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { AnyEvalSuite, Baseline, Comparison, EvalContext, SuiteResult } from "./types";

/** Runs suites, compares them with their baselines and renders a report (spec 02 Req 11.2–11.3). */

export async function loadDataset<C>(suite: AnyEvalSuite, datasetsDir: string): Promise<C[]> {
  const raw = await readFile(join(datasetsDir, suite.dataset), "utf8");
  const cases: C[] = [];
  const ids = new Set<string>();
  raw.split(/\r?\n/).forEach((line, i) => {
    if (!line.trim()) return;
    let json: unknown;
    try {
      json = JSON.parse(line);
    } catch {
      throw new Error(`${suite.dataset}:${i + 1}: not valid JSON`);
    }
    const parsed = suite.caseSchema.safeParse(json);
    if (!parsed.success)
      throw new Error(
        `${suite.dataset}:${i + 1}: ${parsed.error.issues[0]?.message ?? "invalid case"}`,
      );
    const id = suite.caseId(parsed.data);
    if (ids.has(id)) throw new Error(`${suite.dataset}:${i + 1}: duplicate case id ${id}`);
    ids.add(id);
    cases.push(parsed.data as C);
  });
  if (cases.length === 0) throw new Error(`${suite.dataset}: no cases`);
  return cases;
}

export async function runSuite(
  suite: AnyEvalSuite,
  cases: unknown[],
  ctx: EvalContext,
  model: string,
): Promise<SuiteResult> {
  const sums: Record<string, { total: number; n: number }> = {};
  const failedCases: string[] = [];
  const included = cases.filter((c) => !suite.skip?.(c, ctx));
  for (const c of included) {
    const score = await suite.run(c, ctx);
    if (ctx.fixtures && ctx.fixtures.remaining > 0) {
      throw new Error(
        `case ${suite.caseId(c)}: recorded responses were left unused (fixture out of step)`,
      );
    }
    if (!score.passed)
      failedCases.push(`${suite.caseId(c)}${score.note ? ` (${score.note})` : ""}`);
    for (const [m, v] of Object.entries(score.metrics)) {
      const s = (sums[m] ??= { total: 0, n: 0 });
      s.total += v;
      s.n += 1;
    }
  }
  const template = ctx.prompts.get(suite.prompt.id, suite.prompt.version);
  return {
    suite: suite.id,
    agent: suite.agent,
    prompt: { ...suite.prompt, templateHash: template.templateHash },
    model,
    mode: ctx.mode,
    cases: included.length,
    metrics: Object.fromEntries(Object.entries(sums).map(([m, s]) => [m, round(s.total / s.n)])),
    failedCases,
  };
}

const round = (x: number) => Math.round(x * 10_000) / 10_000;

/**
 * Pass when every metric meets its threshold and none fell below the baseline by more than
 * `tolerance`. A baseline for another agent or prompt version is reported, not compared: a new
 * version starts its own baseline. The same prompt version with different text fails, because
 * prompt versions are immutable once used.
 */
export function compare(
  result: SuiteResult,
  thresholds: Record<string, number>,
  baseline: Baseline | null,
  tolerance = 0.02,
): Comparison {
  const problems: string[] = [];
  const sameVersions =
    baseline !== null &&
    baseline.agent.version === result.agent.version &&
    baseline.prompt.version === result.prompt.version &&
    baseline.mode === result.mode;
  // A prompt version is never edited once used (prompts/README.md): same version, new text fails.
  const edited = sameVersions && baseline.prompt.templateHash !== result.prompt.templateHash;
  const comparable = sameVersions && !edited;
  if (edited) {
    problems.push(
      `prompt ${result.prompt.id} v${result.prompt.version} changed after its baseline: add v${result.prompt.version + 1} instead`,
    );
  } else if (baseline && !comparable) {
    problems.push("baseline is for another agent/prompt version or mode: not compared");
  }
  const metrics = new Set([...Object.keys(result.metrics), ...Object.keys(thresholds)]);
  const rows = [...metrics].sort().map((metric) => {
    const value = result.metrics[metric];
    const threshold = thresholds[metric] ?? null;
    const base = comparable ? (baseline.metrics[metric] ?? null) : null;
    let ok = true;
    if (value === undefined) {
      ok = false;
      problems.push(`${metric}: no case measured it`);
    } else {
      if (threshold !== null && value < threshold) {
        ok = false;
        problems.push(`${metric}: ${value} is below the threshold ${threshold}`);
      }
      if (base !== null && value < base - tolerance) {
        ok = false;
        problems.push(`${metric}: ${value} fell below the baseline ${base}`);
      }
    }
    return { metric, value: value ?? 0, baseline: base, threshold, ok };
  });
  return { suite: result.suite, passed: !edited && rows.every((r) => r.ok), rows, problems };
}

export function toBaseline(result: SuiteResult, now = new Date()): Baseline {
  const { failedCases, ...rest } = result;
  void failedCases;
  return { ...rest, recordedAt: now.toISOString() };
}

export function renderReport(
  results: { result: SuiteResult; comparison: Comparison }[],
  now = new Date(),
): string {
  const lines = [
    `# Evaluation report`,
    ``,
    `Run: ${now.toISOString()} · mode: ${results[0]?.result.mode ?? "n/a"}`,
    ``,
  ];
  for (const { result, comparison } of results) {
    lines.push(
      `## ${result.suite} ${comparison.passed ? "✅ pass" : "❌ FAIL"}`,
      ``,
      `Agent ${result.agent.id} v${result.agent.version} · prompt ${result.prompt.id} v${result.prompt.version} (${result.prompt.templateHash.slice(0, 12)}) · model ${result.model} · ${result.cases} cases`,
      ``,
      `| Metric | Value | Baseline | Threshold | |`,
      `| --- | --- | --- | --- | --- |`,
      ...comparison.rows.map(
        (r) =>
          `| ${r.metric} | ${r.value} | ${r.baseline ?? "–"} | ${r.threshold ?? "–"} | ${r.ok ? "ok" : "**fail**"} |`,
      ),
      ``,
    );
    if (comparison.problems.length) lines.push(...comparison.problems.map((p) => `- ${p}`), ``);
    if (result.failedCases.length) lines.push(`Failed cases: ${result.failedCases.join(", ")}`, ``);
  }
  return lines.join("\n");
}
