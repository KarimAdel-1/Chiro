/**
 * Spec 06 preview of the desktop live window (normal and compact) on demo data. The practice
 * page is real now: `capture-practice.mjs` runs it end to end.
 *   node e2e/capture-live.mjs <outDir> [baseUrl]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/live", base = "http://localhost:3000"] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const hideDev = "nextjs-portal{display:none!important}";
const errors = [];

const browser = await chromium.launch({ channel: "msedge" });

async function context(viewport, mobile = false) {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${page.url()}: ${e}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`${page.url()}: ${m.text()}`));
  return page;
}
async function shot(page, path, file, fullPage = false) {
  await page.goto(base + path, { waitUntil: "load", timeout: 180000 });
  await page.addStyleTag({ content: hideDev });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${outDir}/${file}`, fullPage });
}

const win = await context({ width: 1280, height: 800 });
await shot(win, "/dev/desktop-live", "desktop-live-1280.png");
const compact = await context({ width: 420, height: 820 });
await shot(compact, "/dev/desktop-live?view=compact", "desktop-compact-420.png");

console.log(errors.length ? errors.join("\n") : "no console errors");
await browser.close();
