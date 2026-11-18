/**
 * Spec 03 task 3.3: Settings → Question bank at 1440 and 390 px. Adds two demo questions the
 * first time (skipped when they're already there), then captures the list and the add form.
 *   node e2e/capture-question-bank.mjs <outDir> [baseUrl]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/question-bank", base = "http://localhost:3000"] =
  process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const email = process.env.DEMO_EMAIL ?? "owner@northwind.example.com";
const password = process.env.DEMO_PASSWORD ?? "demo-password-2026";
const hideDev = "nextjs-portal{display:none!important}";
const errors = [];
const browser = await chromium.launch({ channel: "msedge" });

const demo = [
  {
    text: "How would you find out why a page got slow after a release?",
    points: [
      "Compares metrics from before and after the release",
      "Profiles the slow path instead of guessing",
      "Rolls back first if users are hurt",
    ],
  },
  {
    text: "Tell me about a time you changed a decision after new data came in.",
    points: ["Names the data and where it came from", "Says what changed and who was told"],
  },
];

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
  await page.goto(`${base}/app/northwind/settings/question-bank`, {
    waitUntil: "load",
    timeout: 180000,
  });
  await page.addStyleTag({ content: hideDev });
  await page.getByRole("heading", { name: "Question bank" }).waitFor({ timeout: 120000 });

  for (const q of demo) {
    if (await page.getByText(q.text).count()) continue;
    await page.getByRole("button", { name: "Add question" }).click();
    await page.getByLabel("Question").fill(q.text);
    for (const [i, p] of q.points.entries()) await page.getByLabel(`Key point ${i + 1}`).fill(p);
    await page.locator("form").getByRole("button", { name: "Add question" }).click();
    await page.getByText(q.text).waitFor({ timeout: 30000 });
  }
  await page.waitForTimeout(500);
  await page.screenshot({ path: `${outDir}/${prefix}-list.png`, fullPage: true });

  await page.getByRole("button", { name: "Add question" }).click();
  await page.getByLabel("Question").fill("How do you keep a database migration safe?");
  await page.getByLabel("Key point 1").fill("Backwards compatible first");
  await page.waitForTimeout(400);
  await page.screenshot({ path: `${outDir}/${prefix}-add.png`, fullPage: true });
  await ctx.close();
}
await browser.close();
console.log(errors.length ? errors.join("\n") : "no page errors");
