/**
 * Screenshots of Kiro evidence for the write-up and video (docs/kiro/media/): specs, hooks,
 * steering, eval reports and terminal output, rendered as simple pages and captured with Playwright.
 *   node e2e/capture-evidence.mjs <name> <title> <file|-> [more files…]
 * A file ending in .md is rendered as markdown; .json / .jsonl / .txt / .log as code; "-" reads
 * stdin as terminal output. Writes docs/kiro/media/<name>.png. No network: everything is inline.
 */
import { readFileSync } from "node:fs";
import { mkdir } from "node:fs/promises";
import { basename, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const [name, title, ...files] = process.argv.slice(2);
if (!name || !title || files.length === 0) {
  console.error("usage: node e2e/capture-evidence.mjs <name> <title> <file|-> [more files…]");
  process.exit(2);
}

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const inline = (s) =>
  esc(s)
    .replace(/`([^`]+)`/g, "<code>$1</code>")
    .replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "<u>$1</u>");

/** Just enough markdown for specs and logs: headings, lists, checkboxes, tables, code, text. */
function markdown(src) {
  const out = [];
  const lines = src.replace(/\r\n/g, "\n").split("\n");
  let i = 0;
  while (i < lines.length) {
    const l = lines[i];
    if (l.startsWith("```")) {
      const body = [];
      i++;
      while (i < lines.length && !lines[i].startsWith("```")) body.push(lines[i++]);
      out.push(`<pre>${esc(body.join("\n"))}</pre>`);
      i++;
      continue;
    }
    const h = /^(#{1,4})\s+(.*)$/.exec(l);
    if (h) {
      out.push(`<h${h[1].length}>${inline(h[2])}</h${h[1].length}>`);
      i++;
      continue;
    }
    if (/^\|/.test(l)) {
      const rows = [];
      while (i < lines.length && /^\|/.test(lines[i])) rows.push(lines[i++]);
      const cells = (r) =>
        r
          .replace(/^\||\|$/g, "")
          .split("|")
          .map((c) => c.trim());
      const body = rows.filter((r) => !/^\|\s*-/.test(r));
      out.push(
        `<table>${body
          .map(
            (r, k) =>
              `<tr>${cells(r)
                .map((c) => (k === 0 ? `<th>${inline(c)}</th>` : `<td>${inline(c)}</td>`))
                .join("")}</tr>`,
          )
          .join("")}</table>`,
      );
      continue;
    }
    const li = /^(\s*)[-*]\s+(.*)$/.exec(l);
    if (li) {
      const depth = Math.floor(li[1].length / 2);
      let text = inline(li[2]);
      text = text
        .replace(/^\[x\]\s*/i, '<span class="box done">✓</span>')
        .replace(/^\[ \]\s*/, '<span class="box">&nbsp;</span>');
      out.push(`<div class="li" style="margin-left:${depth * 22}px">• ${text}</div>`);
      i++;
      continue;
    }
    if (l.trim()) out.push(`<p>${inline(l)}</p>`);
    i++;
  }
  return out.join("\n");
}

function section(file) {
  if (file === "-") return `<pre class="term">${esc(readFileSync(0, "utf8"))}</pre>`;
  const path = resolve(ROOT, file);
  const text = readFileSync(path, "utf8");
  const label = `<div class="file">${esc(file.replace(/\\/g, "/"))}</div>`;
  if (/\.md$/.test(path)) return `${label}<div class="md">${markdown(text)}</div>`;
  return `${label}<pre>${esc(text)}</pre>`;
}

const html = `<!doctype html><html><head><meta charset="utf-8"><style>
  body { margin: 0; background: #0f1115; color: #e6e6e6; font: 14px/1.5 "Segoe UI", system-ui, sans-serif; }
  header { padding: 18px 28px; background: #171a21; border-bottom: 1px solid #2a2f3a; }
  header h1 { margin: 0; font-size: 20px; } header .sub { color: #8b93a7; font-size: 12px; }
  main { padding: 18px 28px; }
  .file { margin: 18px 0 6px; color: #7aa2f7; font: 12px Consolas, monospace; }
  .md h1, .md h2, .md h3, .md h4 { margin: 14px 0 6px; color: #fff; } .md h1 { font-size: 18px; } .md h2 { font-size: 16px; } .md h3, .md h4 { font-size: 14px; }
  .md p, .li { margin: 3px 0; } .li { color: #d7d9e0; }
  code { background: #232835; padding: 1px 5px; border-radius: 4px; font: 12px Consolas, monospace; color: #c3e88d; }
  pre { background: #161922; border: 1px solid #2a2f3a; border-radius: 6px; padding: 12px; font: 12px/1.45 Consolas, monospace; white-space: pre-wrap; word-break: break-word; color: #d7d9e0; }
  pre.term { background: #0b0d10; color: #b5f0b5; }
  table { border-collapse: collapse; margin: 8px 0; } th, td { border: 1px solid #2a2f3a; padding: 4px 10px; } th { background: #1c2030; }
  .box { display: inline-block; width: 14px; height: 14px; border: 1px solid #6b7280; border-radius: 3px; margin-right: 6px; font-size: 11px; line-height: 14px; text-align: center; }
  .box.done { background: #2e7d32; border-color: #2e7d32; color: #fff; }
  strong { color: #fff; }
</style></head><body><header><h1>${esc(title)}</h1><div class="sub">Kiviro · Kiroween 2026 · ${new Date().toISOString().slice(0, 10)}</div></header>
<main>${files.map(section).join("\n")}</main></body></html>`;

const outDir = join(ROOT, "docs", "kiro", "media");
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ channel: process.env.PW_CHANNEL ?? "msedge" });
const page = await (
  await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 })
).newPage();
await page.setContent(html, { waitUntil: "load" });
const out = join(outDir, `${basename(name).replace(/[^a-z0-9._-]/gi, "-")}.png`);
await page.screenshot({ path: out, fullPage: true });
await browser.close();
console.warn(`wrote ${out.slice(ROOT.length + 1)}`);
