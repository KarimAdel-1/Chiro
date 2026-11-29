#!/usr/bin/env node
/**
 * Finds translation keys the code uses that don't exist in the messages (a missing key shows
 * on screen as its raw name, e.g. "board.tabs.upcoming"), and keys missing from a language.
 * Static keys only: t("a.b") and t(`a.b`) with no ${}; dynamic keys are listed for review.
 *   node apps/web/scripts/check-messages.mjs
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const LOCALES = ["en", "ar", "de", "es", "fr"];
const messages = Object.fromEntries(
  LOCALES.map((l) => [l, JSON.parse(readFileSync(join(root, "messages", `${l}.json`), "utf8"))]),
);

const has = (obj, path) =>
  path.split(".").reduce((o, k) => (o && typeof o === "object" ? o[k] : undefined), obj) !==
  undefined;

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.(tsx?|mjs)$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

const missing = [];
const dynamic = [];
for (const f of [...files(join(root, "src")), ...files(join(root, "../../packages/ui/src"))]) {
  const text = readFileSync(f, "utf8");
  // const t = useTranslations("ns") | await getTranslations("ns") | getTranslations({ namespace: "ns" })
  const binds = [
    ...text.matchAll(
      /(?:const|let)\s+(\w+)\s*=\s*(?:await\s+)?(?:useTranslations|getTranslations)\(\s*(?:"([\w.]+)"|\{\s*[^}]*namespace:\s*"([\w.]+)"[^}]*\})?\s*\)/g,
    ),
  ];
  for (const [i, b] of binds.entries()) {
    const v = b[1];
    const ns = b[2] ?? b[3] ?? "";
    // A component's `t` reaches until the next declaration of the same name in the file.
    const next = binds.slice(i + 1).find((x) => x[1] === v);
    const scope = text.slice(b.index, next ? next.index : undefined);
    for (const m of scope.matchAll(
      new RegExp(`\\b${v}(?:\\.rich|\\.raw|\\.markup)?\\(\\s*(["'\`])([^"'\`]+)\\1`, "g"),
    )) {
      const key = m[2];
      if (m[1] === "`" && key.includes("${")) {
        // The part before the variable must at least be a group of keys ("tabs." → tabs).
        const prefix = key.slice(0, key.indexOf("${")).replace(/\.$/, "");
        const full = [ns, prefix].filter(Boolean).join(".");
        if (full && !has(messages.en, full)) missing.push(`${f.replace(root, "")}: ${full}.*`);
        dynamic.push(`${f.replace(root, "")}: ${v}(\`${key}\`) in "${ns}"`);
        continue;
      }
      const full = ns ? `${ns}.${key}` : key;
      if (!has(messages.en, full)) missing.push(`${f.replace(root, "")}: ${full}`);
    }
  }
}

// Every language has every English key.
const leaves = (o, pre = "") =>
  Object.entries(o).flatMap(([k, v]) =>
    v && typeof v === "object" ? leaves(v, `${pre}${k}.`) : [`${pre}${k}`],
  );
const enKeys = leaves(messages.en);
const gaps = LOCALES.slice(1).flatMap((l) =>
  enKeys.filter((k) => !has(messages[l], k)).map((k) => `${l}: ${k}`),
);

console.log(`Missing in en.json (${missing.length}):`);
for (const m of [...new Set(missing)]) console.log("  " + m);
console.log(`\nMissing in other languages (${gaps.length}):`);
for (const g of gaps.slice(0, 200)) console.log("  " + g);
console.log(`\nDynamic keys to review (${dynamic.length}):`);
for (const d of [...new Set(dynamic)].slice(0, 80)) console.log("  " + d);
process.exitCode = missing.length || gaps.length ? 1 : 0;
