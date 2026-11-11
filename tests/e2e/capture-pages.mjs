/**
 * Design review capture for all public pages: top-of-page and scrolled screenshots, the mega-menu
 * open, and a check that the header hides on scroll down and returns on scroll up.
 *   node e2e/capture-pages.mjs <outDir> [baseUrl]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out", base = "http://localhost:3000"] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const pages = [
  "/product",
  "/product/copilot",
  "/product/desktop-app",
  "/solutions",
  "/solutions/agencies",
  "/security",
  "/pricing",
  "/faq",
  "/about",
  "/contact",
  "/privacy",
];
const browser = await chromium.launch({ channel: "msedge" });
const ctx = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  reducedMotion: "reduce",
});
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(`${page.url()}: ${e}`));
page.on("console", (m) => m.type() === "error" && errors.push(`${page.url()}: ${m.text()}`));

for (const path of pages) {
  const name = path.replaceAll("/", "_").replace(/^_/, "") || "home";
  await page.goto(base + path, { waitUntil: "domcontentloaded" });
  await page.waitForTimeout(2600);
  await page.screenshot({ path: `${outDir}/${name}-1.png` });
  await page.mouse.move(720, 450);
  for (let i = 0; i < 6; i++) {
    await page.mouse.wheel(0, 260);
    await page.waitForTimeout(90);
  }
  await page.waitForTimeout(2200);
  await page.screenshot({ path: `${outDir}/${name}-2.png` });
}

// Mega-menu
await page.goto(base + "/", { waitUntil: "domcontentloaded" });
await page.waitForTimeout(2000);
await page.getByRole("button", { name: "Product" }).hover();
await page.waitForTimeout(700);
await page.screenshot({
  path: `${outDir}/megamenu-product.png`,
  clip: { x: 0, y: 0, width: 1440, height: 480 },
});
await page.getByRole("button", { name: "Solutions" }).hover();
await page.waitForTimeout(700);
await page.screenshot({
  path: `${outDir}/megamenu-solutions.png`,
  clip: { x: 0, y: 0, width: 1440, height: 480 },
});

// Header: hidden after scrolling down, visible after scrolling up.
await page.mouse.move(720, 600);
for (let i = 0; i < 8; i++) {
  await page.mouse.wheel(0, 300);
  await page.waitForTimeout(80);
}
await page.waitForTimeout(1200);
const afterDown = await page.evaluate(
  () => document.querySelector("header > div").getBoundingClientRect().bottom,
);
await page.mouse.wheel(0, -200);
await page.waitForTimeout(1200);
const afterUp = await page.evaluate(
  () => document.querySelector("header > div").getBoundingClientRect().top,
);
await page.screenshot({
  path: `${outDir}/header-after-scroll-up.png`,
  clip: { x: 0, y: 0, width: 1440, height: 200 },
});

await browser.close();
console.log(
  JSON.stringify(
    { headerHiddenOnDown: afterDown <= 1, headerShownOnUp: afterUp >= -1, errors },
    null,
    2,
  ),
);
