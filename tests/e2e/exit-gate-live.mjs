/**
 * Spec 03 task 8.2 (PAID, owner-approved): the seeded finished interview analysed by the worker
 * on the real provider. Needs the web app and a worker started without AI_FAKE. Starts a re-run
 * (discarding an earlier review); the earlier review stays on screen while it runs, so once the
 * worker logs the run done, capture it with READ_ONLY=1 (screenshot and the review's JSON).
 *   node e2e/exit-gate-live.mjs <outDir> [baseUrl]
 *   READ_ONLY=1 node e2e/exit-gate-live.mjs <outDir> [baseUrl]
 */
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/exit-gate", base = "http://localhost:3000"] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const email = process.env.DEMO_EMAIL ?? "owner@northwind.example.com";
const password = process.env.DEMO_PASSWORD ?? "demo-password-2026";
const browser = await chromium.launch({ channel: "msedge" });
const page = await (
  await browser.newContext({ viewport: { width: 1440, height: 1000 } })
).newPage();
let assessmentUrl = null;
page.on("request", (r) => {
  if (/\/sessions\/[0-9a-f-]{36}\/assessment$/.test(r.url())) assessmentUrl = r.url();
});

await page.goto(`${base}/sign-in`, { waitUntil: "networkidle", timeout: 180000 });
await page.fill('input[name="email"]', email);
await page.fill('input[name="password"]', password);
await page.click('button[type="submit"]');
await page.waitForURL(/\/app/, { timeout: 120000 });
await page.goto(`${base}/app/northwind/interviews`, { waitUntil: "load", timeout: 180000 });
await page.getByRole("button", { name: /Awaiting review/ }).waitFor({ timeout: 120000 });
let opened = false;
for (const tab of [/Awaiting review/, /Completed/]) {
  await page.getByRole("button", { name: tab }).click();
  const link = page
    .getByRole("listitem")
    .filter({ hasText: "Screening" })
    .getByRole("link", { name: /^(Review|Report)$/ })
    .first();
  if (
    await link.waitFor({ state: "visible", timeout: 15000 }).then(
      () => true,
      () => false,
    )
  ) {
    const href = await link.getAttribute("href");
    console.log("opening", href);
    await page.goto(`${base}${href}`, { waitUntil: "load", timeout: 180000 });
    opened = true;
    break;
  }
}
if (!opened) throw new Error("The seeded finished interview isn't on the board.");
const started = Date.now();
// READ_ONLY=1: only capture the current review (after the worker finished). The Re-run button's
// request is caught and aborted, just to learn the session's assessment URL.
if (process.env.READ_ONLY === "1") {
  await page.route(/\/sessions\/[0-9a-f-]{36}\/assessment$/, (route) => {
    assessmentUrl = route.request().url();
    return route.request().method() === "POST" ? route.abort() : route.continue();
  });
  await page
    .getByRole("button", { name: /Re-run analysis/ })
    .first()
    .click();
  await page.waitForTimeout(1500);
  await page.unroute(/\/sessions\/[0-9a-f-]{36}\/assessment$/);
  await page.reload({ waitUntil: "load" });
} else {
  const rerun = page
    .getByRole("button", { name: /Re-run analysis|Run analysis|Try again/ })
    .first();
  await rerun.waitFor({ timeout: 60000 });
  await rerun.click();
  const discard = page.getByRole("button", { name: "Discard my review and re-run" });
  if (
    await discard.waitFor({ timeout: 8000 }).then(
      () => true,
      () => false,
    )
  )
    await discard.click();
}

// The page checks every 3 s; wait for the new review (or a failure) for up to 6 minutes.
const done = await page
  .getByText(/Competency ratings|The analysis didn't finish/)
  .first()
  .waitFor({ timeout: 360000 })
  .then(
    () => true,
    () => false,
  );
await page.waitForTimeout(4000);
const seconds = Math.round((Date.now() - started) / 1000);
await page.addStyleTag({ content: "nextjs-portal{display:none!important}" });
await page.screenshot({ path: `${outDir}/review.png`, fullPage: true });
const payload = assessmentUrl
  ? await (await page.request.get(assessmentUrl.replace(/^https?:\/\/[^/]+/, base))).json()
  : null;
await writeFile(`${outDir}/payload.json`, JSON.stringify(payload, null, 2));
console.log(
  JSON.stringify({
    done,
    seconds,
    url: page.url(),
    state: payload?.state,
    errorCode: payload?.errorCode,
  }),
);
await browser.close();
