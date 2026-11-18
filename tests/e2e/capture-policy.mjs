/**
 * Spec 03 task 3.2: the assessment policy screens (workspace settings and a role's policy tab),
 * at 1440 and 390 px.
 *   node e2e/capture-policy.mjs <outDir> [baseUrl]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/policy", base = "http://localhost:3000"] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const email = process.env.DEMO_EMAIL ?? "owner@northwind.example.com";
const password = process.env.DEMO_PASSWORD ?? "demo-password-2026";
const hideDev = "nextjs-portal{display:none!important}";
const errors = [];
const browser = await chromium.launch({ channel: "msedge" });

for (const [prefix, viewport, mobile] of [
  ["desktop", { width: 1440, height: 1000 }, false],
  ["phone", { width: 390, height: 844 }, true],
]) {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${prefix} ${page.url()}: ${e}`));
  await page.goto(`${base}/sign-in`, { waitUntil: "networkidle", timeout: 180000 });
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/app/, { timeout: 120000 });
  await page.goto(`${base}/app/northwind/settings/policy`, { waitUntil: "load", timeout: 180000 });
  await page.addStyleTag({ content: hideDev });
  await page.getByText("Coverage needed for a score").waitFor({ timeout: 120000 });
  await page.screenshot({ path: `${outDir}/${prefix}-workspace.png`, fullPage: true });
  await page.goto(`${base}/app/northwind/roles`, { waitUntil: "load", timeout: 180000 });
  const href = await page.locator('a[href*="/roles/"]').first().getAttribute("href");
  await page.goto(`${base}${href}?tab=policy`, { waitUntil: "load", timeout: 180000 });
  await page.addStyleTag({ content: hideDev });
  await page.getByText("Competency weights").waitFor({ timeout: 120000 });
  await page.screenshot({ path: `${outDir}/${prefix}-role.png`, fullPage: true });
  await ctx.close();
}
await browser.close();
console.log(errors.length ? errors.join("\n") : "no page errors");
