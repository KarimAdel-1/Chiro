/**
 * Phone check: what a 390×844 screen actually shows (viewport, not full page), with the tab bar,
 * pinned bars and sheets in place.
 *   node e2e/capture-phone.mjs <outDir> [baseUrl]
 */
import { mkdir } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/phone", base = "http://localhost:3000"] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });

const email = process.env.DEMO_EMAIL ?? "owner@northwind.example.com";
const password = process.env.DEMO_PASSWORD ?? "demo-password-2026";
const ws = "/app/northwind";

const browser = await chromium.launch({ channel: "msedge" });
const ctx = await browser.newContext({
  viewport: { width: 390, height: 844 },
  deviceScaleFactor: 2,
  isMobile: true,
  hasTouch: true,
});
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

const shot = async (name, path, after) => {
  await page.goto(base + path, { waitUntil: "load", timeout: 90000 });
  await page.waitForTimeout(1800);
  if (after) await after();
  await page.screenshot({ path: `${outDir}/${name}.png` });
};

// Real records have UUIDs: find the seeded candidate's profile through the list.
await page.goto(`${base}${ws}/candidates?q=Maya%20Okafor`, { waitUntil: "load", timeout: 90000 });
const candidatePath = await page
  .locator('a:has-text("Open profile of Maya Okafor")')
  .first()
  .getAttribute("href");

await shot("dashboard", ws);
await shot("candidates", `${ws}/candidates`);
await shot("candidates-drawer", `${ws}/candidates`, async () => {
  await page.locator("text=Maya Okafor >> visible=true").first().click();
  await page.waitForTimeout(1200);
  await page
    .getByText("Loading…")
    .first()
    .waitFor({ state: "detached", timeout: 60000 })
    .catch(() => {});
});
await shot("candidate", candidatePath);
await shot("roles", `${ws}/roles`);
await shot("interviews", `${ws}/interviews`);
await shot("report", `${ws}/reports/r1`, async () => {
  await page.mouse.wheel(0, 1400);
  await page.waitForTimeout(900);
});
await shot("assistant", `${ws}/assistant`);
await shot("assistant-history", `${ws}/assistant`, async () => {
  await page.getByRole("button", { name: "History" }).click();
  await page.waitForTimeout(700);
});
// Spec 05: schedule an interview through the dialog, shoot the dialog and its prep page (manual
// path), then delete the interview again. The seeded plan (task 12, `pnpm db:seed`) is shot as it
// is: `prep-seeded` and `prep-seeded-cv`.
const MARK = "Created by the screenshot script; deleted when it ends.";
const workspaceId = (
  await (await page.request.get(`${base}/api/v1/workspaces`)).json()
).workspaces.find((w) => `/app/${w.slug}` === ws)?.workspaceId;
/** Delete the interviews this script created (also those left by a run that crashed). */
async function cleanup() {
  const list = await (
    await page.request.get(`${base}/api/v1/workspaces/${workspaceId}/interviews`)
  ).json();
  for (const i of list.items ?? []) {
    if (i.note !== MARK) continue;
    const res = await page.request.delete(
      `${base}/api/v1/workspaces/${workspaceId}/interviews/${i.id}`,
    );
    if (res.status() !== 204) errors.push(`cleanup: DELETE interview returned ${res.status()}`);
  }
}
await cleanup();
await shot("schedule-dialog", candidatePath, async () => {
  await page.getByRole("button", { name: "Schedule", exact: true }).first().click();
  await page.waitForTimeout(900);
  await page.getByLabel("Note (optional)").fill(MARK);
});
await page.getByRole("dialog").getByRole("button", { name: "Schedule", exact: true }).click();
await page.getByRole("dialog").waitFor({ state: "detached", timeout: 90000 });
const interviews = (
  await (await page.request.get(`${base}/api/v1/workspaces/${workspaceId}/interviews`)).json()
).items;
const scripted = interviews.find((i) => i.note === MARK);
const seeded = interviews.find(
  (i) => i.note !== MARK && i.candidateName === "Maya Okafor" && i.roundType === "technical",
);
if (!scripted) errors.push("the scheduled interview isn't in the list");
if (!seeded) errors.push("no seeded interview: run `pnpm db:seed`");
const prepPath = `${ws}/interviews/${scripted?.id}`;
await shot("interviews-scheduled", `${ws}/interviews`);
await shot("prep", prepPath);
await shot("prep-questions", prepPath, async () => {
  await Promise.all([
    page.waitForResponse((r) => r.url().endsWith("/plan") && r.request().method() === "GET", {
      timeout: 90000,
    }),
    page.getByRole("button", { name: "Add template questions" }).click(),
  ]);
  await page.waitForTimeout(1200);
  await page.getByRole("heading", { name: "Questions" }).scrollIntoViewIfNeeded();
  await page.waitForTimeout(600);
});
await shot("prep-source", prepPath, async () => {
  const chip = page.locator('button:has-text("CV: "), button:has-text("Requirement: ")').first();
  await chip.scrollIntoViewIfNeeded();
  await chip.click();
  await page.waitForTimeout(1200);
});
if (seeded) {
  const seededPath = `${ws}/interviews/${seeded.id}`;
  await shot("prep-seeded", seededPath, async () => {
    await page.getByRole("heading", { name: "Claims to verify" }).scrollIntoViewIfNeeded();
    await page.waitForTimeout(600);
  });
  await shot("prep-seeded-cv", seededPath, async () => {
    await page.locator('button:has-text("CV: ")').first().click();
    await page.locator("mark").first().waitFor({ timeout: 60000 });
    await page.waitForTimeout(800);
  });
}
await cleanup();
await shot("account-menu", ws, async () => {
  await page.click('button[aria-haspopup="menu"]');
  await page.waitForTimeout(500);
});

console.log(errors.length ? errors.join("\n") : "no console errors");
await browser.close();
