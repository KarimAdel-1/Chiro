/**
 * Full-page captures of public pages with every scroll-triggered animation played: scrolls down in
 * steps first so whileInView / ScrollTrigger content is revealed, then shoots the whole page.
 *   node e2e/capture-site.mjs <outDir> [baseUrl] [width] [paths...]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/site", base = "http://localhost:3000", width = "1440", ...rest] =
  process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const paths = rest.length
  ? rest
  : ["/", "/product", "/product/copilot", "/solutions", "/solutions/agencies"];

const browser = await chromium.launch({ channel: "msedge" });
const ctx = await browser.newContext({ viewport: { width: Number(width), height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(`${page.url()}: ${e}`));
page.on("console", (m) => m.type() === "error" && errors.push(`${page.url()}: ${m.text()}`));

for (const path of paths) {
  await page.goto(base + path, { waitUntil: "load", timeout: 120000 });
  await page.waitForTimeout(1500);
  const height = await page.evaluate(() => document.documentElement.scrollHeight);
  for (let y = 0; y < height; y += 600) {
    await page.mouse.wheel(0, 600);
    await page.waitForTimeout(350);
  }
  await page.waitForTimeout(1500);
  const name = path === "/" ? "home" : path.slice(1).replaceAll("/", "-");
  await page.screenshot({ path: `${outDir}/${name}.png`, fullPage: true });
}

console.log(errors.length ? errors.join("\n") : "no console errors");
await browser.close();
