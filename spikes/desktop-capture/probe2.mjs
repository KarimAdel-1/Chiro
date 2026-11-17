// Fixed overhead per call and the priority tier. PAID (fractions of a cent). node probe2.mjs --live
import fs from "node:fs";
import path from "node:path";
import OpenAI from "openai";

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
const out = [];
for (const [model, tier, effort] of [
  ["gpt-4.1-mini", "default"],
  ["gpt-4.1-mini", "priority"],
  ["gpt-6-luna", "default", "none"],
  ["gpt-6-luna", "priority", "none"],
]) {
  const ms = [],
    ttft = [],
    tiers = [];
  for (let i = 0; i < 3; i++) {
    const t = performance.now();
    let first = null;
    // Streamed one-word answer: time to first token is the fixed cost of a call from here.
    const stream = await client.responses.create({
      model,
      input: "Reply with the single word: ok",
      max_output_tokens: 16,
      stream: true,
      ...(tier === "priority" ? { service_tier: "priority" } : {}),
      ...(effort ? { reasoning: { effort } } : {}),
    });
    for await (const ev of stream) {
      if (ev.type === "response.output_text.delta" && first === null) first = performance.now() - t;
      if (ev.type === "response.completed") tiers.push(ev.response.service_tier);
    }
    ms.push(Math.round(performance.now() - t));
    ttft.push(Math.round(first ?? -1));
  }
  const row = { model, tier, ttft, total: ms, servedTier: tiers };
  out.push(row);
  console.log(JSON.stringify(row));
}
fs.writeFileSync(path.join(here, "out/probe2.json"), JSON.stringify(out, null, 2));
