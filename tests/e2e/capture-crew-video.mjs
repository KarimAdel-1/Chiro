/**
 * Video of a Kiro Crew Task Runner run, for the Kiro write-up and the submission video.
 *   CREW_URL=<sign-in URL from `kirocrew token`> node e2e/capture-crew-video.mjs <name> [seconds]
 * Opens the local Crew dashboard headless (Edge if PW_CHANNEL=msedge), goes to Task Runner, opens
 * the newest run and records its DAG view, then the task list. Writes docs/kiro/media/<name>.webm
 * and a still <name>.png. The sign-in URL holds a short-lived token: it comes from the
 * environment, is never logged and never written to disk; the video shows no address bar.
 */
import { mkdir, rename, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";

const ROOT = resolve(fileURLToPath(new URL("../..", import.meta.url)));
const [name, secondsArg] = process.argv.slice(2);
const url = process.env.CREW_URL;
if (!name || !url) {
  console.error("usage: CREW_URL=<sign-in URL> node e2e/capture-crew-video.mjs <name> [seconds]");
  process.exit(2);
}
const seconds = Number(secondsArg ?? 60);
const media = join(ROOT, "docs/kiro/media");
const tmp = join(ROOT, ".tools/crew-video");
const size = { width: 1440, height: 900 };

await mkdir(media, { recursive: true });
await rm(tmp, { recursive: true, force: true });
const browser = await chromium.launch({
  ...(process.env.PW_CHANNEL ? { channel: process.env.PW_CHANNEL } : {}),
});
const context = await browser.newContext({
  viewport: size,
  colorScheme: "dark",
  recordVideo: { dir: tmp, size },
});
const page = await context.newPage();

/** Click the first visible match; a missing control shouldn't stop the recording. */
async function tryClick(locator, label) {
  try {
    await locator.first().click({ timeout: 15_000 });
    await page.waitForTimeout(1500);
  } catch {
    console.log(`(not found: ${label})`);
  }
}

await page.goto(url, { waitUntil: "domcontentloaded", timeout: 60_000 });
await page.waitForTimeout(4000);
await tryClick(page.getByText("Task Runner", { exact: true }), "Task Runner");
await tryClick(page.getByText(/Crew task: write/), "newest run");
await tryClick(page.getByText("DAG", { exact: true }), "DAG tab");

// The DAG view refreshes itself as steps move from Pending to Running to Done.
await page.waitForTimeout(Math.max(10, seconds - 20) * 1000);
await page.screenshot({ path: join(media, `${name}.png`) });

// The step list, then back to the graph.
await tryClick(page.getByText("Tasks", { exact: true }), "Tasks tab");
await page.waitForTimeout(8000);
await tryClick(page.getByText("DAG", { exact: true }), "DAG tab");
await page.waitForTimeout(4000);

const video = page.video();
await context.close();
await browser.close();
const out = join(media, `${name}.webm`);
await rename(await video.path(), out);
await rm(tmp, { recursive: true, force: true });
console.log(`wrote ${out}`);
