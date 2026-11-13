// Secret scanning used by the pre-commit hook. Pure functions, so they can be tested directly.
// Findings report rule names and line numbers only, never the matched value.

/** Token formats that are never legitimate in the repository. */
export const RULES = [
  { id: "openai-key", re: /\bsk-(?:proj-|svcacct-|admin-)?[A-Za-z0-9_-]{32,}/ },
  { id: "github-token", re: /\b(?:github_pat_[A-Za-z0-9_]{40,}|gh[pousr]_[A-Za-z0-9]{36,})\b/ },
  { id: "aws-access-key", re: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/ },
  { id: "private-key", re: /-----BEGIN (?:[A-Z]+ )?PRIVATE KEY-----/ },
  { id: "resend-key", re: /\bre_[A-Za-z0-9]{8}_[A-Za-z0-9]{16,}\b/ },
  { id: "slack-token", re: /\bxox[abprs]-[A-Za-z0-9-]{20,}/ },
  { id: "stripe-live-key", re: /\b(?:sk|rk)_live_[A-Za-z0-9]{20,}/ },
];

/** Files that must never be committed, whatever they contain. */
export function isForbiddenFile(path) {
  const name = path.split("/").pop() ?? "";
  if (name === ".env.example") return false;
  return (
    name === ".env" ||
    /^\.env\.(?!example$)/.test(name) ||
    /\.(pem|key|p12|pfx)$/i.test(name) ||
    /^id_(rsa|ed25519|ecdsa)$/.test(name)
  );
}

/**
 * Scan text. `knownSecrets` are real values from the local environment (e.g. the GitHub MCP
 * token, the auth secret in .env); any exact occurrence is a leak even if it has no known format.
 */
export function scanText(text, knownSecrets = []) {
  const findings = [];
  const lines = text.split(/\r?\n/);
  lines.forEach((line, i) => {
    for (const rule of RULES) if (rule.re.test(line)) findings.push({ line: i + 1, rule: rule.id });
    for (const secret of knownSecrets) {
      if (secret.length >= 16 && line.includes(secret))
        findings.push({ line: i + 1, rule: "local-secret" });
    }
  });
  return findings;
}

/** Values in a .env file worth protecting: long, non-placeholder values of secret-like keys. */
export function secretsFromEnvFile(content) {
  const values = [];
  for (const line of content.split(/\r?\n/)) {
    const m =
      /^\s*([A-Z0-9_]*(?:SECRET|TOKEN|KEY|PASSWORD|PAT)[A-Z0-9_]*)\s*=\s*"?([^"#\s]+)"?/.exec(line);
    if (!m) continue;
    const value = m[2];
    if (value.length < 16 || /replace|change-?me|example|placeholder|local-dev/i.test(value))
      continue;
    values.push(value);
  }
  return values;
}
