/**
 * Spec 06 task 18: Settings → Recording & consent, and "Copy notice line" on the interview page.
 * Switches to the "transcribed, not recorded" wording, checks the version-change note, then
 * restores the page without saving. Screenshots at 1440 and 390 px.
 *   node e2e/capture-settings.mjs <outDir> [baseUrl]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/settings", base = "http://localhost:3000"] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const email = process.env.DEMO_EMAIL ?? "owner@northwind.example.com";
const password = process.env.DEMO_PASSWORD ?? "demo-password-2026";
const hideDev = "nextjs-portal{display:none!important}";
const errors = [];
const browser = await chromium.launch({ channel: "msedge" });

async function run(viewport, mobile, prefix) {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  });
  await ctx.grantPermissions(["clipboard-read", "clipboard-write"], { origin: base });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${prefix} ${page.url()}: ${e}`));
  page.on(
    "console",
    (m) => m.type() === "error" && errors.push(`${prefix} ${page.url()}: ${m.text()}`),
  );
  await page.goto(`${base}/sign-in`, { waitUntil: "networkidle", timeout: 180000 });
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/app/, { timeout: 120000 });

  await page.goto(`${base}/app/northwind/settings`, { waitUntil: "load", timeout: 180000 });
  await page.getByRole("link", { name: "Recording & consent" }).click();
  await page.waitForURL(/settings\/recording$/, { timeout: 120000 });
  await page.addStyleTag({ content: hideDev });
  await page.getByText("not legal advice").first().waitFor({ timeout: 60000 });
  await page.screenshot({ path: `${outDir}/${prefix}-recording.png`, fullPage: true });
  await page.getByRole("button", { name: /transcribed, not recorded/ }).click();
  await page.getByText(/Saving creates notice version/).waitFor({ timeout: 10000 });
  if (await page.getByLabel("Record audio").isChecked())
    errors.push(`${prefix}: recording still on`);
  await page.screenshot({ path: `${outDir}/${prefix}-recording-transcribed.png`, fullPage: true });

  await page.goto(`${base}/app/northwind/interviews`, { waitUntil: "load", timeout: 180000 });
  const link = page.locator('a[href*="/interviews/"]').filter({ hasNotText: "Practice" }).first();
  await link.click();
  await page.waitForURL(/interviews\/[0-9a-f-]{36}$/, { timeout: 120000 });
  await page.addStyleTag({ content: hideDev });
  const copy = page.getByRole("button", { name: /Copy notice line/ });
  await copy.waitFor({ timeout: 60000 });
  await copy.click();
  await page.getByText("Copied").waitFor({ timeout: 5000 });
  const clip = await page.evaluate(() => navigator.clipboard.readText()).catch(() => "");
  if (!/recorded and transcribed|transcribed, not recorded/.test(clip))
    errors.push(`${prefix}: clipboard "${clip}"`);
  await page.screenshot({ path: `${outDir}/${prefix}-interview-copy.png`, fullPage: !mobile });
  await ctx.close();
}

await run({ width: 1440, height: 900 }, false, "desktop");
await run({ width: 390, height: 844 }, true, "phone");
await browser.close();
console.log(errors.length ? `ERRORS:\n${errors.join("\n")}` : "no console errors");
