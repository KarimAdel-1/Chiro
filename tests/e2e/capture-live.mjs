/**
 * Spec 06 previews: the browser practice page (1440 and 390) and the desktop live window (normal
 * and compact), on demo data. Signs in as the seed owner.
 *   node e2e/capture-live.mjs <outDir> [baseUrl]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/live", base = "http://localhost:3000"] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const email = process.env.DEMO_EMAIL ?? "owner@northwind.example.com";
const password = process.env.DEMO_PASSWORD ?? "demo-password-2026";
const hideDev = "nextjs-portal{display:none!important}";
const errors = [];

const browser = await chromium.launch({ channel: "msedge" });

async function context(viewport, mobile = false) {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await ctx.newPage();
  page.on("pageerror", (e) => errors.push(`${page.url()}: ${e}`));
  page.on("console", (m) => m.type() === "error" && errors.push(`${page.url()}: ${m.text()}`));
  return page;
}
async function signIn(page) {
  await page.goto(`${base}/sign-in`, { waitUntil: "networkidle", timeout: 180000 });
  await page.waitForTimeout(1200);
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', password);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/app/, { timeout: 120000 });
}
async function shot(page, path, file, fullPage = false) {
  await page.goto(base + path, { waitUntil: "load", timeout: 180000 });
  await page.addStyleTag({ content: hideDev });
  await page.waitForTimeout(2500);
  await page.screenshot({ path: `${outDir}/${file}`, fullPage });
}

const desk = await context({ width: 1440, height: 900 });
await signIn(desk);
await shot(desk, "/app/northwind/practice/preview", "practice-1440.png");

const phone = await context({ width: 390, height: 844 }, true);
await signIn(phone);
await shot(phone, "/app/northwind/practice/preview", "practice-390.png");
await phone.mouse.wheel(0, 900);
await phone.waitForTimeout(900);
await phone.screenshot({ path: `${outDir}/practice-390-suggestions.png` });

const win = await context({ width: 1280, height: 800 });
await shot(win, "/dev/desktop-live", "desktop-live-1280.png");
const compact = await context({ width: 420, height: 820 });
await shot(compact, "/dev/desktop-live?view=compact", "desktop-compact-420.png");

console.log(errors.length ? errors.join("\n") : "no console errors");
await browser.close();
