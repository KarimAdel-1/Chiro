/**
 * Closing CTA check: idle glow, a fast mouse sweep (dots light up and get pushed), a click
 * shockwave, and the phone layout.
 *   node e2e/check-cta.mjs <outDir> [baseUrl]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/cta", base = "http://localhost:3000"] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ channel: "msedge" });
const errors = [];

for (const [name, viewport] of [
  ["desktop", { width: 1440, height: 900 }],
  ["phone", { width: 390, height: 844 }],
]) {
  const page = await browser.newPage({ viewport });
  page.on("pageerror", (e) => errors.push(`${name}: ${e}`));
  await page.goto(`${base}/pricing`, { waitUntil: "load", timeout: 120000 });
  const cta = page.getByText("Create your workspace").last();
  await cta.scrollIntoViewIfNeeded();
  await page.waitForTimeout(2500);
  const card = await page.locator("canvas").last().boundingBox();
  await page.screenshot({ path: `${outDir}/${name}-idle.png` });
  if (name === "desktop" && card) {
    // Resting hover: the glow around a still pointer.
    await page.mouse.move(card.x + card.width * 0.16, card.y + card.height * 0.5, { steps: 25 });
    await page.waitForTimeout(700);
    await page.screenshot({ path: `${outDir}/${name}-hover.png` });
    const y = card.y + card.height * 0.3;
    await page.mouse.move(card.x + 40, y);
    for (let i = 0; i <= 14; i++) {
      await page.mouse.move(card.x + 40 + (card.width - 80) * (i / 14), y + Math.sin(i / 2) * 40);
      await page.waitForTimeout(16);
    }
    await page.waitForTimeout(60);
    await page.screenshot({ path: `${outDir}/${name}-sweep.png` });
    await page.mouse.click(card.x + card.width * 0.2, card.y + card.height * 0.7);
    await page.waitForTimeout(120);
    await page.screenshot({ path: `${outDir}/${name}-click.png` });
  }
  await page.close();
}
console.log(errors.length ? errors.join("\n") : "no page errors");
await browser.close();
