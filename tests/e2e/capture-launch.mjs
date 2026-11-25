/**
 * The "Open in Kiviro" launch tab: Start on the board opens it in a new tab; the page asks the
 * browser to open the desktop app. 1440 and 390 px.
 *   node e2e/capture-launch.mjs <outDir> [baseUrl]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/launch", base = "http://localhost:3000"] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const errors = [];
const browser = await chromium.launch({ channel: "msedge" });
for (const [prefix, viewport, mobile] of [
  ["desktop", { width: 1440, height: 900 }, false],
  ["phone", { width: 390, height: 844 }, true],
]) {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${prefix}: ${e}`));
  await page.goto(`${base}/sign-in`, { waitUntil: "networkidle", timeout: 180000 });
  await page.fill('input[name="email"]', process.env.DEMO_EMAIL ?? "owner@northwind.example.com");
  await page.fill('input[name="password"]', process.env.DEMO_PASSWORD ?? "demo-password-2026");
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/app/, { timeout: 120000 });
  await page.goto(`${base}/app/northwind/interviews`, { waitUntil: "load", timeout: 180000 });
  const start = page.getByRole("link", { name: /^Start in the Kiviro app/ }).first();
  await start.waitFor({ timeout: 120000 });
  const target = await start.getAttribute("target");
  const href = await start.getAttribute("href");
  console.log(prefix, "start link", { target, href });
  await page.goto(`${base}${href}`, { waitUntil: "load", timeout: 180000 });
  await page.getByText("Opening Kiviro for this interview").waitFor({ timeout: 120000 });
  const link = await page.getByRole("link", { name: "Open Kiviro" }).getAttribute("href");
  console.log(prefix, "app link", link);
  await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
  await page.waitForTimeout(4500);
  await page.screenshot({ path: `${outDir}/${prefix}-launch.png` });
  await ctx.close();
}
await browser.close();
console.log(errors.length ? errors.join("\n") : "no page errors");
