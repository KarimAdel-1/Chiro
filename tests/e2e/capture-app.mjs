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

// Spec 05: the schedule dialog and the manual prep path need an interview of their own, so this
// schedules one through the dialog and deletes it at the end. (Scheduling locks the role's
// published rubric version; that lock stays, as it would for a real interview.) The seeded plan
// (spec 05 task 12, `pnpm db:seed`) is shot as it is: `prep-seeded` and `prep-seeded-cv`.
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
await page.goto(base + candidatePath, { waitUntil: "load", timeout: 90000 });
await page.waitForTimeout(2000);
await page.getByRole("button", { name: "Schedule", exact: true }).first().click();
await page.waitForTimeout(900);
await page.getByLabel("Note (optional)").fill(MARK);
await page.screenshot({ path: `${outDir}/schedule-dialog.png` });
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
const prepPath = `${ws}/interviews/${scripted?.id}`;
pages.push(["prep", prepPath]);
const seededPath = seeded ? `${ws}/interviews/${seeded.id}` : null;
if (seededPath) pages.push(["prep-seeded", seededPath]);
else errors.push("no seeded interview: run `pnpm db:seed`");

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
// The drawer fetches the profile, timeline, next interview and CV coverage (slow on a cold dev server).
await page
  .getByText("Loading…")
  .first()
  .waitFor({ state: "detached", timeout: 60000 })
  .catch(() => {});
await page.screenshot({ path: `${outDir}/candidates-drawer.png` });
await page.keyboard.press("Escape");
await page.click('button[aria-haspopup="menu"]');
await page.waitForTimeout(500);
await page.screenshot({ path: `${outDir}/account-menu.png` });
await page.keyboard.press("Escape");

// The prep page with content: a person's question, template questions, then a source chip.
await page.goto(base + prepPath, { waitUntil: "load", timeout: 90000 });
await page.waitForTimeout(1500);
await page.getByLabel("Question").last().fill("How did you keep the design system consistent?");
// Wait for each write and the plan reload after it (first calls compile the routes in dev).
const reloaded = () =>
  page.waitForResponse((r) => r.url().endsWith("/plan") && r.request().method() === "GET", {
    timeout: 90000,
  });
await Promise.all([reloaded(), page.getByRole("button", { name: "Add question" }).click()]);
await Promise.all([
  reloaded(),
  page.getByRole("button", { name: "Add template questions" }).click(),
]);
await page.waitForTimeout(1200);
await page.screenshot({ path: `${outDir}/prep-questions.png`, fullPage: true });
await page.locator("details summary").first().click();
await page.waitForTimeout(400);
const chip = page.locator('button:has-text("CV: "), button:has-text("Requirement: ")').first();
await chip.scrollIntoViewIfNeeded();
await chip.click();
await page.waitForTimeout(1200);
await page.screenshot({ path: `${outDir}/prep-source.png` });
await page.keyboard.press("Escape");

// The seeded plan's first CV citation, opened at its span.
if (seededPath) {
  await page.goto(base + seededPath, { waitUntil: "load", timeout: 90000 });
  await page.waitForTimeout(1500);
  await page.locator('button:has-text("CV: ")').first().click();
  await page.locator("mark").first().waitFor({ timeout: 60000 });
  await page.waitForTimeout(800);
  await page.screenshot({ path: `${outDir}/prep-seeded-cv.png` });
  await page.keyboard.press("Escape");
}

// Clean up: the interview (with its plan) goes; the dev database keeps only seeded data.
await cleanup();

console.log(errors.length ? errors.join("\n") : "no console errors");
await browser.close();
