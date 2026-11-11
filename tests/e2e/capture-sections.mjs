/**
 * Screenshot specific sections: scrolls to the first element containing the given text, waits for
 * its animation, and captures the viewport. Reduce-motion is emulated (animations must still run).
 *   node e2e/capture-sections.mjs <outDir> [baseUrl]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out", base = "http://localhost:3000"] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });

const shots = [
  ["/solutions/agencies", "One consistent interview process", "sol-agencies-hero", 200],
  ["/solutions/agencies", "How your day", "sol-agencies-workflow", -120],
  ["/solutions/interviewers", "How your day", "sol-interviewers-workflow", -120],
  ["/solutions/interviewers", "Be present", "sol-interviewers-hero", 260],
  ["/solutions/hr-teams", "Structured hiring", "sol-hr-hero", 260],
  ["/solutions/hiring-managers", "Clear evidence", "sol-managers-hero", 260],
  ["/solutions", "A dashboard for", "sol-showcase", -120],
  ["/product/copilot", "How it", "prod-copilot-how", -120],
  ["/product/candidates", "How it", "prod-candidates-how", -120],
  ["/product/desktop-app", "Everything", "prod-desktop-bento", -120],
];

const browser = await chromium.launch({ channel: "msedge" });
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce",
});
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(`${page.url()}: ${e}`));

for (const [path, text, name, offset] of shots) {
  await page.goto(base + path, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(1500);
  await page.evaluate(
    ([t, off]) => {
      const el = [...document.querySelectorAll("h1,h2,p")].find((n) => n.textContent?.includes(t));
      if (el) window.scrollTo(0, el.getBoundingClientRect().top + window.scrollY + off);
    },
    [text, offset],
  );
  await page.waitForTimeout(2600);
  await page.screenshot({ path: `${outDir}/${name}.png` });
}
await browser.close();
console.log(JSON.stringify({ errors }, null, 2));
