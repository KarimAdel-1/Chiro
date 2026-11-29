#!/usr/bin/env node
/**
 * Finds words written straight into the app's screens instead of the messages files, so they
 * would stay in English when the language changes: JSX text and the text attributes people see
 * or hear (aria-label, placeholder, title, alt). The marketing site is English by design and
 * not scanned.
 *   node apps/web/scripts/find-hardcoded-text.mjs
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const DIRS = [
  "src/components/app",
  "src/components/practice",
  "src/app/app",
  "src/app/(auth)",
  "src/app/desktop",
  "../../packages/ui/src",
];

function files(dir) {
  const out = [];
  for (const name of readdirSync(dir)) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) out.push(...files(p));
    else if (/\.tsx$/.test(name) && !/\.test\./.test(name)) out.push(p);
  }
  return out;
}

const hits = [];
for (const d of DIRS) {
  for (const f of files(join(root, d))) {
    const lines = readFileSync(f, "utf8").split("\n");
    lines.forEach((line, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(line)) return;
      // JSX text between tags: >Some words<
      for (const m of line.matchAll(/>([^<>{}]*[A-Za-z]{3,}[^<>{}]*)</g)) {
        const text = m[1].trim();
        if (!text || (/^[\w.-]+$/.test(text) && text.length < 4)) continue;
        hits.push(`${relative(root, f)}:${i + 1}  text: ${text}`);
      }
      // JSX text alone on a line (between multi-line tags)
      const alone = line.trim();
      if (
        /^[A-Z][A-Za-z ,.'’!?:;()-]{3,}$/.test(alone) &&
        !/^(import|export|return|const|let|type|interface)\b/.test(alone)
      )
        hits.push(`${relative(root, f)}:${i + 1}  text: ${alone}`);
      for (const m of line.matchAll(
        /\b(aria-label|placeholder|title|alt)="([^"]*[A-Za-z]{2,}[^"]*)"/g,
      ))
        hits.push(`${relative(root, f)}:${i + 1}  ${m[1]}: ${m[2]}`);
    });
  }
}
for (const h of hits) console.log(h);
console.log(`\n${hits.length} candidates`);
