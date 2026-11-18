/**
 * Spec 03 D16/D17: the interview report document (draft, then approved) at 1440 and 390 px, and
 * its PDF. Uses the seeded finished Screening interview; approves its review through the API
 * (opens every rating, accepts the proposals) when it isn't approved yet.
 *   node e2e/capture-report.mjs <outDir> [baseUrl]
 */
import { mkdir, writeFile } from "node:fs/promises";
import { chromium } from "@playwright/test";

const [outDir = "./visual-out/report", base = "http://localhost:3000"] = process.argv.slice(2);
await mkdir(outDir, { recursive: true });
const browser = await chromium.launch({ channel: "msedge" });
// The dev overlay, and the sticky app bar and mobile tab bar (they overlap element screenshots).
const hide =
  "nextjs-portal{display:none!important} body>div header.sticky,nav.fixed,div.fixed{position:static!important}";

async function signedIn(viewport, mobile = false) {
  const ctx = await browser.newContext({
    viewport,
    deviceScaleFactor: mobile ? 2 : 1,
    isMobile: mobile,
    hasTouch: mobile,
  });
  const page = await ctx.newPage();
  await page.goto(`${base}/sign-in`, { waitUntil: "networkidle", timeout: 180000 });
  await page.fill('input[name="email"]', process.env.DEMO_EMAIL ?? "owner@northwind.example.com");
  await page.fill('input[name="password"]', process.env.DEMO_PASSWORD ?? "demo-password-2026");
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/app/, { timeout: 120000 });
  return page;
}

async function openReview(page) {
  await page.goto(`${base}/app/northwind/interviews`, { waitUntil: "load", timeout: 180000 });
  await page.getByRole("button", { name: /Awaiting review/ }).waitFor({ timeout: 120000 });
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
      await page.goto(`${base}${href}`, { waitUntil: "load", timeout: 180000 });
      await page.addStyleTag({ content: hide });
      await page.getByRole("article").waitFor({ timeout: 60000 });
      return href.match(/interviews\/([0-9a-f-]{36})/)[1];
    }
  }
  throw new Error("The seeded finished interview isn't on the board.");
}

async function shoot(page, file) {
  const doc = page.getByRole("article");
  await doc.scrollIntoViewIfNeeded();
  // Let the in-view animations finish on every section.
  for (let y = 0; y < 6000; y += 500) {
    await page.mouse.wheel(0, 500);
    await page.waitForTimeout(120);
  }
  await page.waitForTimeout(800);
  await doc.screenshot({ path: `${outDir}/${file}` });
}

const page = await signedIn({ width: 1440, height: 1000 });
const interviewId = await openReview(page);
const ws = (await (await page.request.get(`${base}/api/v1/workspaces`)).json()).workspaces.find(
  (w) => w.slug === "northwind",
).workspaceId;
let sessionUrl = null;
page.on("request", (r) => {
  if (/\/sessions\/[0-9a-f-]{36}\/assessment$/.test(r.url())) sessionUrl = r.url();
});
await page.route(/\/sessions\/[0-9a-f-]{36}\/assessment$/, (route) =>
  route.request().method() === "POST" ? route.abort() : route.continue(),
);
const rerun = page.getByRole("button", { name: /Re-run analysis/ }).first();
if (await rerun.isVisible()) await rerun.click();
await page.waitForTimeout(1500);
await page.unroute(/\/sessions\/[0-9a-f-]{36}\/assessment$/);
let a = sessionUrl ? (await (await page.request.get(sessionUrl)).json()).assessment : null;
if (a && a.report.status !== "approved") {
  await shoot(page, "desktop-draft.png");
  const A = `${base}/api/v1/workspaces/${ws}/assessments/${a.id}`;
  for (const r of a.ratings) await page.request.post(`${A}/ratings/${r.id}/open`);
  a = (await (await page.request.post(`${A}/ratings/accept-all`)).json()).assessment;
  a = (
    await (
      await page.request.post(`${A}/report/approve`, { data: { revision: a.report.revision } })
    ).json()
  ).assessment;
}
await page.reload({ waitUntil: "load" });
await page.addStyleTag({ content: hide });
await page.getByRole("article").waitFor({ timeout: 60000 });
await shoot(page, "desktop-approved.png");
const pdf = await page.request.get(
  `${base}/api/v1/workspaces/${ws}/interviews/${interviewId}/report-pdf`,
);
await writeFile(`${outDir}/report.pdf`, await pdf.body());

const phone = await signedIn({ width: 390, height: 844 }, true);
await openReview(phone);
await shoot(phone, "phone-approved.png");
console.log(JSON.stringify({ pdf: pdf.status(), report: a?.report?.status }));
await browser.close();
