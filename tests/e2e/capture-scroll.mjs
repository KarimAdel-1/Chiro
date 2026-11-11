/**
 * Viewport screenshots while scrolling down a page, so pinned / scroll-driven sections are seen
 * the way a visitor sees them.
 *   node e2e/capture-scroll.mjs <outDir> <baseUrl> <step> <paths...>
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/scroll", base = "http://localhost:3000", step = "800", ...paths] =
  process.argv.slice(2);
await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({ channel: "msedge" });
const ctx = await browser.newContext({ viewport: { width: 1440, height: 900 } });
const page = await ctx.newPage();

for (const path of paths.length ? paths : ["/"]) {
  await page.goto(base + path, { waitUntil: "load", timeout: 120000 });
  await page.waitForTimeout(1500);
  const name = path === "/" ? "home" : path.slice(1).replaceAll("/", "-");
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  let i = 0;
  for (let y = 0; y < height; y += Number(step)) {
    await page.mouse.wheel(0, Number(step));
    await page.waitForTimeout(1300);
    await page.screenshot({ path: `${outDir}/${name}-${String(i++).padStart(2, "0")}.png` });
  }
}
await browser.close();
console.log("done");
