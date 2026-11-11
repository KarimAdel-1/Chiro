/**
 * Visual capture for design review: opens the landing page in Edge with the OS "reduce motion"
 * preference ON (animations must still play), takes timed hero frames, scrolls through every
 * section with the mouse wheel.
 *
 *   node e2e/visual-capture.mjs <outDir> [baseUrl] [width] [height]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out", base = "http://localhost:3000", w = "1440", h = "900"] =
  process.argv.slice(2);
const width = Number(w);
const height = Number(h);
await mkdir(outDir, { recursive: true });

const browser = await chromium.launch({ channel: "msedge" });
const context = await browser.newContext({
  viewport: { width, height },
  deviceScaleFactor: 1,
  reducedMotion: "reduce", // simulate Windows "Animation effects: off"
});
const page = await context.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(String(e)));
page.on("console", (m) => m.type() === "error" && errors.push(m.text()));

await page.goto(base, { waitUntil: "domcontentloaded" });
for (const t of [300, 1200, 2200, 3600]) {
  await page.waitForTimeout(
    t === 300 ? 300 : t - [300, 1200, 2200, 3600][[300, 1200, 2200, 3600].indexOf(t) - 1],
  );
  await page.screenshot({ path: `${outDir}/${width}-hero-${t}ms.png` });
}

async function wheelTo(selector, label, settle = 2600) {
  const y = await page.evaluate((sel) => {
    const el = document.querySelector(sel);
    return el ? el.getBoundingClientRect().top + window.scrollY : null;
  }, selector);
  if (y === null) {
    errors.push(`missing ${selector}`);
    return;
  }
  // Wheel in steps so smooth scrolling and scroll-linked animations behave like a person.
  let current = await page.evaluate(() => window.scrollY);
  const target = Math.max(0, y - 40);
  while (Math.abs(target - current) > 10) {
    const step = Math.sign(target - current) * Math.min(Math.abs(target - current), 220);
    await page.mouse.wheel(0, step);
    await page.waitForTimeout(60);
    current += step;
  }
  await page.waitForTimeout(settle);
  await page.screenshot({ path: `${outDir}/${width}-${label}.png` });
}

await page.mouse.move(width / 2, height / 2);
await wheelTo("#platform", "platform");
await page.mouse.wheel(0, 500);
await page.waitForTimeout(2600);
await page.screenshot({ path: `${outDir}/${width}-platform-dashboard.png` });
await wheelTo("section:nth-of-type(3)", "team-cards", 3200);
await wheelTo("#how-it-works", "copilot-1");
if (width >= 1024) {
  for (const [i, frac] of [
    [2, 0.3],
    [3, 0.55],
    [4, 0.8],
  ]) {
    await page.mouse.wheel(0, Math.round(height * 0.75 * (frac > 0.5 ? 1 : 1)));
    await page.waitForTimeout(1800);
    await page.screenshot({ path: `${outDir}/${width}-copilot-${i}.png` });
  }
}
await page.mouse.wheel(0, 1600);
await page.waitForTimeout(2400);
await page.screenshot({ path: `${outDir}/${width}-principles.png` });
await page.mouse.wheel(0, 1000);
await page.waitForTimeout(2400);
await page.screenshot({ path: `${outDir}/${width}-faq.png` });
await page.mouse.wheel(0, 3000);
await page.waitForTimeout(3000);
await page.screenshot({ path: `${outDir}/${width}-cta-footer.png` });

const reduced = await page.evaluate(() => matchMedia("(prefers-reduced-motion: reduce)").matches);
await context.close();
await browser.close();
console.log(JSON.stringify({ reducedMotionEmulated: reduced, errors }, null, 2));
