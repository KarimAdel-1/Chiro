// node --test infra/hooks  (pnpm test:hooks)
// Fake values below are built at runtime so this file itself never matches the scanner.
import assert from "node:assert/strict";
import { test } from "node:test";
import { isForbiddenFile, scanText, secretsFromEnvFile } from "./secret-scan.mjs";

const fake = (prefix, n, ch = "a") => prefix + ch.repeat(n);

test("detects common token formats and reports only line and rule", () => {
  const text = [
    "const ok = 1;",
    `key = "${fake("sk-proj-", 40)}"`,
    `token: ${fake("github_pat_", 50, "B")}`,
    `aws=${"AKIA" + "ABCDEFGHIJKLMNOP"}`,
    `-----BEGIN ${"RSA "}PRIVATE KEY-----`,
  ].join("\n");
  const found = scanText(text);
  assert.deepEqual(
    found.map((f) => [f.line, f.rule]),
    [
      [2, "openai-key"],
      [3, "github-token"],
      [4, "aws-access-key"],
      [5, "private-key"],
    ],
  );
  for (const f of found) assert.deepEqual(Object.keys(f).sort(), ["line", "rule"]);
});

test("ignores placeholders and short look-alikes", () => {
  const text = [
    "BETTER_AUTH_SECRET=replace-with-at-least-32-random-characters",
    "OPENAI_API_KEY=",
    "const sk = 'sk-short';",
    "sha512-abcdefghijklmnopqrstuvwxyz0123456789",
  ].join("\n");
  assert.deepEqual(scanText(text), []);
});

test("finds an exact local secret even without a known format", () => {
  const secret = "q9Zt" + "x".repeat(28);
  assert.deepEqual(scanText(`header: ${secret}`, [secret]), [{ line: 1, rule: "local-secret" }]);
});

test("extracts real secrets from .env and skips placeholders", () => {
  const env = [
    `BETTER_AUTH_SECRET=${"r".repeat(43)}`,
    "OBJECT_STORAGE_SECRET_ACCESS_KEY=local-dev-secret-key-change-me",
    "OPENAI_API_KEY=",
    "APP_URL=http://localhost:3000",
  ].join("\n");
  assert.deepEqual(secretsFromEnvFile(env), ["r".repeat(43)]);
});

test("blocks secret-bearing file types", () => {
  for (const f of [".env", "apps/web/.env.local", "certs/server.pem", "id_rsa"]) {
    assert.equal(isForbiddenFile(f), true, f);
  }
  for (const f of [".env.example", "README.md", "packages/ai/src/keys.ts"]) {
    assert.equal(isForbiddenFile(f), false, f);
  }
});
