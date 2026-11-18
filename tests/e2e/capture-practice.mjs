/**
 * Spec 06 practice interview, end to end in fake-provider mode (AI_FAKE=1 on web and realtime):
 * sign in, open Interviews → Practice interview, pick a persona with "contradicts the CV", ask
 * typed questions, and wait for the candidate's answers, suggestions, coverage and the neutral
 * clash. Screenshots at 1440 and 390 px.
 *   node e2e/capture-practice.mjs <outDir> [baseUrl]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/practice", base = "http://localhost:3000"] = process.argv.slice(2);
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

  await page.goto(`${base}/app/northwind/interviews`, { waitUntil: "load", timeout: 180000 });
  await page.getByRole("link", { name: "Practice interview" }).click();
  await page.waitForURL(/interviews\/practice$/, { timeout: 120000 });
  await page.addStyleTag({ content: hideDev });
  await page.getByLabel("Role").selectOption({ label: "Backend Engineer" });
  await page.getByRole("radio", { name: /Sam Rivera/ }).click();
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${outDir}/${prefix}-setup.png`, fullPage: !mobile });
  await page.getByRole("button", { name: "Start practice" }).click();
  await page.waitForURL(/interviews\/practice\/[0-9a-f-]{36}$/, { timeout: 120000 });
  await page.addStyleTag({ content: hideDev });
  await page.getByText("Practice in progress").first().waitFor({ timeout: 60000 });

  const ask = async (q) => {
    const box = page.locator("#practice-question:visible").first();
    await box.waitFor({ timeout: 60000 });
    await box.fill(q);
    await box.press("Enter");
  };
  await ask("Thanks for joining. How is your day going so far?");
  await page.getByText("Pretty good, thanks").first().waitFor({ timeout: 60000 });
  await ask("Tell me about the team you led on the checkout service.");
  await page
    .getByText(/team of 12/)
    .first()
    .waitFor({ timeout: 60000 });
  await page
    .getByText(/To clarify: your CV says/)
    .first()
    .waitFor({ timeout: 60000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: `${outDir}/${prefix}-live.png` });
  if (mobile) {
    await page
      .getByText(/To clarify: your CV says/)
      .first()
      .scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
    await page.screenshot({ path: `${outDir}/${prefix}-suggestions.png` });
  }
  await page.getByRole("button", { name: "End practice" }).first().click();
  await page.getByText("Your practice review is on its way.").waitFor({ timeout: 60000 });
  await page.screenshot({ path: `${outDir}/${prefix}-ended.png` });
  // Spec 03: the practice review once the analysis is done.
  await page.getByRole("link", { name: "Open the practice review" }).click();
  await page.getByRole("heading", { name: "Answer review" }).waitFor({ timeout: 120000 });
  await page.addStyleTag({ content: hideDev });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${outDir}/${prefix}-review.png`, fullPage: !mobile });
  await ctx.close();
}

await run({ width: 1440, height: 900 }, false, "desktop");
await run({ width: 390, height: 844 }, true, "phone");

console.log(errors.length ? errors.join("\n") : "no console errors");
await browser.close();
