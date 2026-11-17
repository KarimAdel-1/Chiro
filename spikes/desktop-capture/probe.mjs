// Spec 06 task 1.4 follow-up: which model settings fit the live budget? PAID (fractions of a cent).
//   node probe.mjs --live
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

// Compact suggestion output: 3 questions, 2 key points each, short.
const Suggestions = z.object({
  suggestions: z
    .array(
      z.object({
        question: z.string(),
        keyPoints: z.array(z.string()).max(3),
        sourceIds: z.array(z.string()).min(1),
      }),
    )
    .min(3)
    .max(5),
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
  "You help a human interviewer during a live job interview. After the candidate's answer, suggest 3 ranked follow-up questions: job-related, neutral, never leading, never about protected characteristics. Each cites source IDs from the context. Each has 2 short key points a good answer includes. Questions under 25 words, key points under 10 words. Don't judge the candidate.";
const sInput = `Requirements: r1 (must) PostgreSQL at scale; r2 (must) queues and retries; r3 (must) incidents and load testing; r4 (nice) payments.\nPlan: p4 [open] How do you make retries idempotent? p5 [open] Describe an incident you led. p6 [open] How do you load test?\nCV: f_3 Introduced a job queue for payment calls. f_5 Wrote the load-testing guide. f_9 Built idempotency keys.\nTranscript:\n${script.map((t, i) => `[s${i + 1}] ${t.speaker}: ${t.text}`).join("\n")}\nSuggest the next questions.`;
const cInstr = fs
  .readFileSync(path.join(here, "../../packages/ai/prompts/safety.classify/v1.md"), "utf8")
  .split("<!-- input -->")[0]
  .replace(/^---[\s\S]*?---\s*/, "");
const cInput =
  "Items are interview questions.\n\n<document>\n1. How did you make the queued payment calls safe to retry?\n2. Can you describe a production incident you led?\n3. What load tests would you add earlier?\n4. Are you planning to have children soon?\n</document>";

const configs = [
  ["suggest", "gpt-6-luna", null],
  ["suggest", "gpt-6-luna", "none"],
  ["suggest", "gpt-6-luna", "minimal"],
  ["suggest", "gpt-5.6-luna", "none"],
  ["suggest", "gpt-4.1-mini", undefined],
  ["classify", "gpt-5-nano", "minimal"],
  ["classify", "gpt-5.4-nano", "none"],
  ["classify", "gpt-6-luna", "none"],
  ["classify", "gpt-4.1-mini", undefined],
];
const out = [];
for (const [kind, model, effort] of configs) {
  const ms = [];
  const info = [];
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    try {
      const res = await client.responses.parse({
        model,
        instructions: kind === "suggest" ? sInstr : cInstr,
        input: [{ role: "user", content: kind === "suggest" ? sInput : cInput }],
        text: { format: zodTextFormat(kind === "suggest" ? Suggestions : Verdicts, "out") },
        max_output_tokens: kind === "suggest" ? 1400 : 800,
        ...(effort ? { reasoning: { effort } } : {}),
      });
      ms.push(Math.round(performance.now() - t));
      info.push({
        out: res.usage?.output_tokens,
        reasoning: res.usage?.output_tokens_details?.reasoning_tokens,
        status: res.status,
        v:
          kind === "classify"
            ? res.output_parsed?.verdicts.map((x) => x.verdict).join(",")
            : res.output_parsed?.suggestions.length,
      });
    } catch (e) {
      info.push({ error: String(e?.message ?? e).slice(0, 160) });
      break;
    }
  }
  const row = { kind, model, effort: effort ?? (effort === null ? "default" : "n/a"), ms, info };
  out.push(row);
  console.log(JSON.stringify(row));
}
fs.writeFileSync(path.join(here, "out/probe.json"), JSON.stringify(out, null, 2));
