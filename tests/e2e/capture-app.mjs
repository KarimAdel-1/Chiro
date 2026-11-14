/**
 * Design review capture for the signed-in /app screens (demo seed account).
 *   node e2e/capture-app.mjs <outDir> [baseUrl] [width]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/app", base = "http://localhost:3000", width = "1440"] =
  process.argv.slice(2);
await mkdir(outDir, { recursive: true });

const email = process.env.DEMO_EMAIL ?? "owner@northwind.example.com";
const password = process.env.DEMO_PASSWORD ?? "demo-password-2026";
const ws = "/app/northwind";
const pages = [
  ["dashboard", ws],
  ["candidates", `${ws}/candidates`],
  ["roles", `${ws}/roles`],
  ["interviews", `${ws}/interviews`],
  ["reports", `${ws}/reports`],
  ["report", `${ws}/reports/r1`],
  ["assistant", `${ws}/assistant`],
  ["settings", `${ws}/settings`],
  ["members", `${ws}/settings/members`],
];

const browser = await chromium.launch({ channel: "msedge" });
const ctx = await browser.newContext({ viewport: { width: Number(width), height: 900 } });
const page = await ctx.newPage();
const errors = [];
page.on("pageerror", (e) => errors.push(`${page.url()}: ${e}`));
page.on("console", (m) => m.type() === "error" && errors.push(`${page.url()}: ${m.text()}`));

await page.goto(`${base}/sign-in`, { waitUntil: "networkidle" });
await page.waitForTimeout(1500);
await page.fill('input[name="email"]', email);
await page.fill('input[name="password"]', password);
await page.click('button[type="submit"]');
await page.waitForURL(/\/app/, { timeout: 120000 });

// Real records have UUIDs: find the seeded candidate and role through their lists.
await page.goto(`${base}${ws}/candidates?q=Maya%20Okafor`, { waitUntil: "load", timeout: 90000 });
const candidatePath = await page
  .locator('a:has-text("Open profile of Maya Okafor")')
  .first()
  .getAttribute("href");
await page.goto(`${base}${ws}/roles`, { waitUntil: "load", timeout: 90000 });
const rolePath = await page
  .getByRole("link", { name: "Senior Frontend Engineer", exact: true })
  .getAttribute("href");
pages.splice(2, 0, ["candidate", candidatePath]);
pages.push(["role", rolePath], ["role-rubric", `${rolePath}?tab=rubric`]);

for (const [name, path] of pages) {
  await page.goto(base + path, { waitUntil: "load", timeout: 90000 });
  await page.waitForTimeout(2200);
  await page.screenshot({ path: `${outDir}/${name}.png`, fullPage: true });
}

// Interactions: candidate drawer, account menu.
await page.goto(`${base}${ws}/candidates`, { waitUntil: "networkidle" });
await page.waitForTimeout(1200);
await page.locator("text=Maya Okafor >> visible=true").first().click();
await page.waitForTimeout(900);
await page.screenshot({ path: `${outDir}/candidates-drawer.png` });
await page.keyboard.press("Escape");
await page.click('button[aria-haspopup="menu"]');
await page.waitForTimeout(500);
await page.screenshot({ path: `${outDir}/account-menu.png` });

console.log(errors.length ? errors.join("\n") : "no console errors");
await browser.close();
