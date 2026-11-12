/**
 * Screenshots for the README (docs/media): landing hero, app dashboard, report review, phone views.
 * Hides the Next.js dev indicator.
 *   node e2e/capture-readme.mjs <outDir> [baseUrl]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "../docs/media", base = "http://localhost:3000"] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const email = process.env.DEMO_EMAIL ?? "owner@northwind.example.com";
const password = process.env.DEMO_PASSWORD ?? "demo-password-2026";
const hideDev = "nextjs-portal{display:none!important}";

const browser = await chromium.launch({ channel: "msedge" });

async function signIn(page) {
  await page.goto(`${base}/sign-in`, { waitUntil: "networkidle" });
  await page.waitForTimeout(1200);
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/app/, { timeout: 120000 });
}

async function shot(page, path, file, after) {
  await page.goto(base + path, { waitUntil: "load", timeout: 90000 });
  await page.addStyleTag({ content: hideDev });
  await page.waitForTimeout(2600);
  if (after) await after();
  await page.screenshot({ path: `${outDir}/${file}` });
}

// Desktop
const desk = await browser.newContext({
  viewport: { width: 1440, height: 900 },
  deviceScaleFactor: 1,
});
const d = await desk.newPage();
await d.goto(`${base}/`, { waitUntil: "load", timeout: 90000 });
await d.addStyleTag({ content: hideDev });
await d.getByText("Everything you need to run").first().scrollIntoViewIfNeeded();
await d.mouse.wheel(0, 260);
await d.waitForTimeout(3200);
await d.screenshot({ path: `${outDir}/landing-dashboard.png` });
await signIn(d);
await shot(d, "/app/northwind", "app-dashboard.png");
await shot(d, "/app/northwind/reports/r1", "app-report-review.png");
await shot(d, "/app/northwind/candidates/maya-okafor", "app-candidate.png");

// Phone
const phone = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
const p = await phone.newPage();
await signIn(p);
await shot(p, "/app/northwind", "phone-dashboard.png");
await shot(p, "/app/northwind/candidates", "phone-candidates.png");
await shot(p, "/app/northwind/assistant", "phone-copilot.png");

await browser.close();
console.log("saved to", outDir);
