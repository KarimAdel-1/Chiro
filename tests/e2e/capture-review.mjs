/**
 * Spec 03 task 6: the seeded finished interview's review (run in fake mode if needed), the
 * Reports list and the candidates list sorted by confirmed score, at 1440 and 390 px.
 *   node e2e/capture-review.mjs <outDir> [baseUrl]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/review", base = "http://localhost:3000"] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const email = process.env.DEMO_EMAIL ?? "owner@northwind.example.com";
const password = process.env.DEMO_PASSWORD ?? "demo-password-2026";
const hideDev = "nextjs-portal{display:none!important}";
const errors = [];
const browser = await chromium.launch({ channel: "msedge" });

async function signIn(page) {
  await page.goto(`${base}/sign-in`, { waitUntil: "networkidle", timeout: 180000 });
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/app/, { timeout: 120000 });
}

/** The seeded finished interview: Awaiting review (or Completed) on the board. */
async function reviewUrl(page) {
  await page.goto(`${base}/app/northwind/interviews`, { waitUntil: "load", timeout: 180000 });
  for (const tab of [/Awaiting review/, /Completed/]) {
    await page.getByRole("button", { name: tab }).click();
    await page.waitForTimeout(600);
    // The seeded finished interview is the Screening round (other finished rounds may come from
    // desktop E2E runs).
    const open = page
      .getByRole("listitem")
      .filter({ hasText: "Screening" })
      .getByRole("link", { name: /^(Review|Report)$/ })
      .first();
    if (await open.isVisible().catch(() => false)) {
      await open.click();
      await page.waitForURL(/interviews\/[0-9a-f-]{36}\/review$/, { timeout: 120000 });
      return page.url().replace(/\/review$/, "");
    }
  }
  throw new Error("no finished interview on the board");
}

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
  await signIn(page);
  const interview = await reviewUrl(page);
  const run = page.getByRole("button", { name: /Run analysis|Try again/ });
  if (await run.isVisible().catch(() => false)) await run.click();
  await page.goto(`${interview}/review`, { waitUntil: "load", timeout: 180000 });
  await page.getByRole("heading", { name: "Answer review" }).waitFor({ timeout: 180000 });
  await page.addStyleTag({ content: hideDev });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${outDir}/${prefix}-review.png`, fullPage: !mobile });
  await page.goto(`${base}/app/northwind/reports`, { waitUntil: "load", timeout: 180000 });
  await page.addStyleTag({ content: hideDev });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${outDir}/${prefix}-reports.png`, fullPage: !mobile });
  await page.goto(`${base}/app/northwind/candidates?sort=score`, {
    waitUntil: "load",
    timeout: 180000,
  });
  await page.addStyleTag({ content: hideDev });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${outDir}/${prefix}-candidates.png`, fullPage: !mobile });
  await ctx.close();
}
await browser.close();
console.log(errors.length ? errors.join("\n") : "no page errors");
