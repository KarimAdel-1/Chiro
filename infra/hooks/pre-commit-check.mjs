// Hook (PreToolUse on the shell tool): before Kiro runs a `git commit`, scan everything the
// commit could include for secrets, and run the licence check when dependencies changed.
// Exit 2 blocks the command; stderr explains why (file and line, never the secret itself).
// Kiro hooks only see the agent's own commands; a person committing by hand isn't covered.
import { existsSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { capture, readPayload, ROOT, run, shellCommand } from "./lib.mjs";
import { isForbiddenFile, scanText, secretsFromEnvFile } from "./secret-scan.mjs";

const command = process.argv[2] ?? shellCommand(readPayload());
if (!/\bgit\b[^\n|;&]*\bcommit\b/.test(command)) process.exit(0);

// Everything that could end up in this commit: staged, modified and new (not ignored) files.
// Over-inclusive on purpose, because one command can `git add … && git commit`.
const lines = (out) => out.split(/\r?\n/).filter(Boolean);
const files = [
  ...new Set([
    ...lines(capture("git", ["diff", "--cached", "--name-only", "--diff-filter=ACMR"])),
    ...lines(capture("git", ["diff", "--name-only", "--diff-filter=ACMR"])),
    ...lines(capture("git", ["ls-files", "--others", "--exclude-standard"])),
  ]),
];

const known = [];
const envPath = join(ROOT, ".env");
if (existsSync(envPath)) known.push(...secretsFromEnvFile(readFileSync(envPath, "utf8")));
for (const name of ["GITHUB_MCP_TOKEN", "OPENAI_API_KEY", "RESEND_API_KEY", "BETTER_AUTH_SECRET"]) {
  const value = process.env[name];
  if (value && value.length >= 16) known.push(value);
}

const problems = [];
for (const file of files) {
  if (isForbiddenFile(file)) {
    problems.push(`${file}: file type must never be committed`);
    continue;
  }
  const abs = join(ROOT, file);
  if (!existsSync(abs) || statSync(abs).size > 2 * 1024 * 1024) continue;
  const text = readFileSync(abs, "utf8");
  if (text.includes("\u0000")) continue; // binary
  for (const f of scanText(text, known)) problems.push(`${file}:${f.line}: ${f.rule}`);
}

if (problems.length > 0) {
  console.error("Commit blocked by the pre-commit secret scan:");
  for (const p of problems) console.error(`  - ${p}`);
  console.error("Remove the secret (use an environment variable) and try again.");
  process.exit(2);
}

if (files.some((f) => /(^|\/)package\.json$|^pnpm-lock\.yaml$/.test(f))) {
  console.log("[hook] dependencies changed → licence check (ADR-014)");
  if (run("pnpm", ["licenses:check"]) !== 0) {
    console.error(
      "Commit blocked: a production dependency has a licence outside the allow-list (ADR-014).",
    );
    process.exit(2);
  }
}

console.log(`[hook] pre-commit check passed (${files.length} file(s) scanned).`);
