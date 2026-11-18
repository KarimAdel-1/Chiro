/**
 * Spec 06 task 27: the Interviews board ("Awaiting review" with the seeded finished session) and
 * the interview page's Session section with the transcript-only playback. 1440 and 390 px.
 *   node e2e/capture-session.mjs <outDir> [baseUrl]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/session", base = "http://localhost:3000"] = process.argv.slice(2);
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
    (m) =>
      m.type() === "error" &&
      !/WebSocket/.test(m.text()) &&
      errors.push(`${prefix} ${page.url()}: ${m.text()}`),
  );
  await page.goto(`${base}/sign-in`, { waitUntil: "networkidle", timeout: 180000 });
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/app/, { timeout: 120000 });
  await page.goto(`${base}/app/northwind/interviews`, { waitUntil: "load", timeout: 180000 });
  await page.addStyleTag({ content: hideDev });
  await page.getByRole("button", { name: /Awaiting review/ }).click();
  await page.waitForTimeout(600);
  await page.screenshot({ path: `${outDir}/${prefix}-board-review.png`, fullPage: !mobile });
  // The row links to the review (spec 03); the session section is on the interview page.
  const review = await page
    .getByRole("link", { name: "Review", exact: true })
    .first()
    .getAttribute("href");
  await page.goto(`${base}${review.replace(/\/review$/, "")}`, {
    waitUntil: "load",
    timeout: 180000,
  });
  await page.addStyleTag({ content: hideDev });
  await page
    .getByText("Transcript only")
    .waitFor({ timeout: 60000 })
    .catch(async (e) => {
      await page.screenshot({ path: `${outDir}/${prefix}-failed.png`, fullPage: true });
      throw e;
    });
  await page.getByText(/load tested at three times/).waitFor({ timeout: 60000 });
  await page.getByRole("heading", { name: "Session" }).scrollIntoViewIfNeeded();
  await page.screenshot({ path: `${outDir}/${prefix}-session.png`, fullPage: !mobile });
  await ctx.close();
}

await run({ width: 1440, height: 900 }, false, "desktop");
await run({ width: 390, height: 844 }, true, "phone");
await browser.close();
console.log(errors.length ? `ERRORS:\n${errors.join("\n")}` : "no console errors");
