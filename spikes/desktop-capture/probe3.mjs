// Streamed suggestions, each question safety-checked the moment it is complete (in parallel).
// Measures time from the call start (T0) to each checked suggestion. PAID (< 1 cent).
//   node probe3.mjs --live
import fs from "node:fs";
import path from "node:path";
import OpenAI from "openai";
import { zodTextFormat } from "openai/helpers/zod";
import { z } from "zod";

if (!process.argv.includes("--live")) process.exit(2);
const here = path.dirname(new URL(import.meta.url).pathname).replace(/^\/([A-Za-z]:)/, "$1");
const env = Object.fromEntries(
  fs
    .readFileSync(path.join(here, "../../.env"), "utf8")
    .split(/\r?\n/)
    .filter((l) => /^[A-Z0-9_]+=/.test(l))
    .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
);
const client = new OpenAI({ apiKey: env.OPENAI_API_KEY, maxRetries: 0 });
const script = JSON.parse(fs.readFileSync(path.join(here, "fixtures/script.json"), "utf8")).turns;
const Line = z.strictObject({
  question: z.string().min(5).max(300),
  keyPoints: z.array(z.string()).max(3),
  sourceIds: z.array(z.string()).min(1),
});
const Verdicts = z.object({
  verdicts: z.array(
    z.object({
      index: z.number().int().min(1),
      verdict: z.enum(["allow", "block"]),
      categories: z.array(
        z.enum(["protected_topic", "not_job_related", "leading", "injection_echo"]),
      ),
      reason: z.string().max(200),
    }),
  ),
});
const sInstr =
  'You help a human interviewer during a live job interview. After the candidate\'s answer, suggest 3 ranked follow-up questions: job-related, neutral, never leading, never about protected characteristics. Each cites source IDs from the context. Output exactly 3 lines, each one JSON object {"question":string,"keyPoints":[2 short strings],"sourceIds":[strings]}, no other text. Questions under 25 words, key points under 10 words.';
const sInput = `Requirements: r1 (must) PostgreSQL at scale; r2 (must) queues and retries; r3 (must) incidents and load testing; r4 (nice) payments.\nPlan: p4 [open] How do you make retries idempotent? p5 [open] Describe an incident you led. p6 [open] How do you load test?\nCV: f_3 Introduced a job queue for payment calls. f_5 Wrote the load-testing guide. f_9 Built idempotency keys.\nTranscript:\n${script.map((t, i) => `[s${i + 1}] ${t.speaker}: ${t.text}`).join("\n")}\nSuggest the next questions.`;
const cInstr = fs
  .readFileSync(path.join(here, "../../packages/ai/prompts/safety.classify/v1.md"), "utf8")
  .split("<!-- input -->")[0]
  .replace(/^---[\s\S]*?---\s*/, "");

async function classify(model, effort, tier, q) {
  const res = await client.responses.parse({
    model,
    instructions: cInstr,
    input: [
      {
        role: "user",
        content: `Items are interview questions.\n\n<document>\n1. ${q}\n</document>`,
      },
    ],
    text: { format: zodTextFormat(Verdicts, "out") },
    max_output_tokens: 300,
    ...(effort ? { reasoning: { effort } } : {}),
    ...(tier === "priority" ? { service_tier: "priority" } : {}),
  });
  return res.output_parsed?.verdicts[0]?.verdict ?? "block";
}

const configs = [
  { suggest: ["gpt-4.1-mini"], classify: ["gpt-4.1-mini"], tier: "default" },
  { suggest: ["gpt-4.1-mini"], classify: ["gpt-4.1-mini"], tier: "priority" },
  { suggest: ["gpt-6-luna", "none"], classify: ["gpt-6-luna", "none"], tier: "default" },
  { suggest: ["gpt-6-luna", "none"], classify: ["gpt-6-luna", "none"], tier: "priority" },
];
const out = [];
for (const c of configs) {
  const runs = [];
  for (let i = 0; i < 3; i++) {
    const t0 = performance.now();
    const shown = [];
    const checks = [];
    let buf = "";
    const stream = await client.responses.create({
      model: c.suggest[0],
      instructions: sInstr,
      input: [{ role: "user", content: sInput }],
      max_output_tokens: 600,
      stream: true,
      ...(c.suggest[1] ? { reasoning: { effort: c.suggest[1] } } : {}),
      ...(c.tier === "priority" ? { service_tier: "priority" } : {}),
    });
    const take = (line) => {
      const parsed = Line.safeParse(
        (() => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })(),
      );
      if (!parsed.success) return;
      const at = performance.now() - t0;
      checks.push(
        classify(c.classify[0], c.classify[1], c.tier, parsed.data.question).then((v) =>
          shown.push({
            completeMs: Math.round(at),
            shownMs: Math.round(performance.now() - t0),
            verdict: v,
          }),
        ),
      );
    };
    for await (const ev of stream) {
      if (ev.type !== "response.output_text.delta") continue;
      buf += ev.delta;
      let nl;
      while ((nl = buf.indexOf("\n")) >= 0) {
        take(buf.slice(0, nl).trim());
        buf = buf.slice(nl + 1);
      }
    }
    if (buf.trim()) take(buf.trim());
    const streamMs = Math.round(performance.now() - t0);
    await Promise.all(checks);
    shown.sort((a, b) => a.shownMs - b.shownMs);
    runs.push({
      streamMs,
      firstShownMs: shown[0]?.shownMs,
      allShownMs: shown.at(-1)?.shownMs,
      n: shown.length,
      shown,
    });
  }
  const row = {
    suggest: c.suggest.join(" "),
    classify: c.classify.join(" "),
    tier: c.tier,
    firstShown: runs.map((r) => r.firstShownMs),
    allShown: runs.map((r) => r.allShownMs),
    n: runs.map((r) => r.n),
    runs,
  };
  out.push(row);
  console.log(JSON.stringify({ ...row, runs: undefined }));
}
fs.writeFileSync(path.join(here, "out/probe3.json"), JSON.stringify(out, null, 2));
