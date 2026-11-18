// Licence gate (ADR-014): fail if any PRODUCTION dependency has a licence outside the allow-list.
//   node infra/ci/check-licenses.mjs
// Reads `pnpm -r licenses list --prod --json`. SPDX expressions: "A OR B" passes if either is
// allowed; "A AND B" needs both. Named exceptions need an ADR (or are listed as proposed and
// still waiting for the product owner's decision, which prints a warning).
import { execFileSync } from "node:child_process";

const ALLOWED = new Set([
  "MIT",
  "Apache-2.0",
  "BSD-2-Clause",
  "BSD-3-Clause",
  "ISC",
  "PostgreSQL",
  "0BSD",
  "CC0-1.0",
  "Unlicense",
]);

/** Package-name exceptions. `adr` = accepted; `proposed` = awaiting the product owner. */
const EXCEPTIONS = {
  gsap: { adr: "ADR-017", reason: "GSAP standard no-charge licence, public site only" },
  geist: { adr: "ADR-017", reason: "SIL OFL-1.1, fonts only" },
  // sharp (LGPL libvips binaries) is deliberately NOT here: ADR-021 removed it. If it comes
  // back, this check fails, which is the point.
  // Pulled in by better-auth's own `vitest` dependency (vitest → vite → lightningcss); never
  // imported by our code, unmodified. MPL-2.0 is file-level copyleft.
  lightningcss: { adr: "ADR-028", reason: "MPL-2.0, transitive via better-auth → vitest" },
  "lightningcss-win32-x64-msvc": { adr: "ADR-028", reason: "MPL-2.0 binary of lightningcss" },
  "lightningcss-linux-x64-gnu": { adr: "ADR-028", reason: "MPL-2.0 binary of lightningcss" },
  "lightningcss-linux-x64-musl": { adr: "ADR-028", reason: "MPL-2.0 binary of lightningcss" },
  "lightningcss-darwin-arm64": { adr: "ADR-028", reason: "MPL-2.0 binary of lightningcss" },
  "lightningcss-darwin-x64": { adr: "ADR-028", reason: "MPL-2.0 binary of lightningcss" },
  "caniuse-lite": {
    adr: "ADR-021",
    reason:
      "CC-BY-4.0 browser-support data via next → browserslist; credited in THIRD_PARTY_NOTICES.md",
  },
};

function strip(expr) {
  return expr
    .trim()
    .replace(/^\((.*)\)$/, "$1")
    .trim();
}

export function isAllowed(expression) {
  const expr = strip(expression);
  if (/\sOR\s/.test(expr)) return expr.split(/\s+OR\s+/).some((e) => isAllowed(e));
  if (/\sAND\s/.test(expr)) return expr.split(/\s+AND\s+/).every((e) => isAllowed(e));
  return ALLOWED.has(expr);
}

const raw = execFileSync("pnpm", ["-r", "licenses", "list", "--prod", "--json"], {
  encoding: "utf8",
  shell: process.platform === "win32",
  maxBuffer: 64 * 1024 * 1024,
});
const byLicense = JSON.parse(raw);

const failures = [];
const warnings = [];
let count = 0;
for (const [license, packages] of Object.entries(byLicense)) {
  for (const pkg of packages) {
    count++;
    if (isAllowed(license)) continue;
    const exception = EXCEPTIONS[pkg.name];
    const label = `${pkg.name}@${pkg.versions.join(",")} (${license})`;
    if (exception?.adr) continue;
    if (exception?.proposed) warnings.push(`${label}: ${exception.reason}`);
    else failures.push(label);
  }
}

for (const w of warnings) console.warn(`PROPOSED EXCEPTION (needs owner decision): ${w}`);
if (failures.length > 0) {
  console.error(`Disallowed licences in production dependencies (ADR-014):`);
  for (const f of failures) console.error(`  - ${f}`);
  process.exit(1);
}
console.warn(`Licence check passed: ${count} production packages.`);
