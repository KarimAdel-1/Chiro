// Secret scan for what the desktop app ships (spec 06 task 22.4). The provider key must never
// reach the app: its variable name or any key-shaped string in a built file fails the build.
// Findings name the rule only, never the matched value.
import { RULES } from "../../infra/hooks/secret-scan.mjs";

// Built from parts so this file itself never contains the name.
export const PROVIDER_KEY_NAME = ["OPENAI", "API", "KEY"].join("_");

/** @param {string} text */
export function scanBundleText(text) {
  const findings = [];
  if (text.includes(PROVIDER_KEY_NAME)) findings.push("provider-key-name");
  for (const r of RULES) if (r.re.test(text)) findings.push(r.id);
  return findings;
}
