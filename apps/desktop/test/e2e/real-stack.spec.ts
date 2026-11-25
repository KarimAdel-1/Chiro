import { mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  _electron as electron,
  chromium,
  expect,
  test,
  type Browser,
  type BrowserContext,
} from "@playwright/test";

/**
 * Spec 06 task 31.3: the desktop app against the real stack in fake mode (`pnpm dev:e2e:fake`
 * with the demo seed and object storage). Runs only with KIVIRO_E2E_REAL=1.
 *
 * Sign-in follows how Electron apps test system-browser OAuth with deep links (notes in
 * docs/kiro/dev-log.md, 18 Nov 2026): the app hands the sign-in URL to the test, a separate
 * browser signs in on the web app and reads the `kiviro://auth` link, and the test delivers it
 * to the running app as Windows does, through the single-instance `second-instance` event.
 *
 * Then: briefing, audio check (Chromium's fake microphone), consent, the live transcript from
 * the fixture source, End & sync with the recording uploaded, and the dashboard shows the
 * session Completed with a playable recording.
 */

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REALTIME = process.env.KIVIRO_REALTIME_URL ?? "ws://localhost:4200/ws";
const PASSWORD = process.env.DEMO_PASSWORD ?? "demo-password-2026";
const OWNER = "owner@northwind.example.com";
const INTERVIEWER = "interviewer@northwind.example.com";
const MARK = "[e2e desktop]";

test.skip(process.env.KIVIRO_E2E_REAL !== "1", "needs the local stack: KIVIRO_E2E_REAL=1");
test.setTimeout(1_200_000);

/** 2.5 s tone, 0.8 s silence, 1.5 s tone, 0.8 s silence (Chromium loops it). */
function toneWav(): Buffer {
  const rate = 48_000;
  const parts: [number, boolean][] = [
    [2.5, true],
    [0.8, false],
    [1.5, true],
    [0.8, false],
  ];
  const n = parts.reduce((a, [s]) => a + Math.round(s * rate), 0);
  const buf = Buffer.alloc(44 + n * 2);
  buf.write("RIFF", 0);
  buf.writeUInt32LE(36 + n * 2, 4);
  buf.write("WAVEfmt ", 8);
  buf.writeUInt32LE(16, 16);
  buf.writeUInt16LE(1, 20);
  buf.writeUInt16LE(1, 22);
  buf.writeUInt32LE(rate, 24);
  buf.writeUInt32LE(rate * 2, 28);
  buf.writeUInt16LE(2, 32);
  buf.writeUInt16LE(16, 34);
  buf.write("data", 36);
  buf.writeUInt32LE(n * 2, 40);
  let o = 44;
  let t = 0;
  for (const [secs, on] of parts)
    for (let i = 0; i < Math.round(secs * rate); i++, t++, o += 2)
      buf.writeInt16LE(on ? Math.round(9000 * Math.sin((2 * Math.PI * 440 * t) / rate)) : 0, o);
  return buf;
}

async function signedIn(browser: Browser, email: string): Promise<BrowserContext> {
  const ctx = await browser.newContext({ baseURL: BASE });
  const page = await ctx.newPage();
  await page.goto("/sign-in", { timeout: 300_000 });
  await page.fill('input[name="email"]', email);
  await page.fill('input[name="password"]', PASSWORD);
  await page.click('button[type="submit"]');
  await page.waitForURL(/\/app/, { timeout: 300_000 });
  await page.close();
  return ctx;
}

test("desktop app on the real stack: sign-in, capture, upload, dashboard", async () => {
  const browser = await chromium.launch({ channel: process.env.PW_CHANNEL });
  const owner = await signedIn(browser, OWNER);
  const interviewer = await signedIn(browser, INTERVIEWER);

  // The owner schedules a fresh interview for the interviewer (the demo's own stay untouched).
  const me = await (await owner.request.get("/api/v1/me")).json();
  const ws = me.workspaces.find((w: { slug: string }) => w.slug === "northwind").workspaceId;
  const members = (await (await owner.request.get(`/api/v1/workspaces/${ws}/members`)).json())
    .members as { userId: string; role: string }[];
  const interviewerId = members.find((m) => m.role === "interviewer")!.userId;
  const list = (await (await owner.request.get(`/api/v1/workspaces/${ws}/interviews`)).json())
    .items as {
    id: string;
    applicationId: string;
    candidateName: string;
    status: string;
    note: string | null;
  }[];
  // Earlier runs' interviews: cancel the ones still scheduled (running ones stay listed as
  // "In progress elsewhere" until the sweep, and are skipped below).
  for (const old of list.filter((i) => i.note?.startsWith(MARK) && i.status === "scheduled")) {
    const r = await owner.request.post(`/api/v1/workspaces/${ws}/interviews/${old.id}/cancel`, {
      headers: { origin: BASE },
    });
    expect(r.ok(), await r.text()).toBe(true);
  }
  const target = list.find((i) => !i.note?.startsWith(MARK))!;
  // A time no other row has, so the desktop row can be told apart from earlier runs'.
  const when = new Date(Date.now() + 2 * 3_600_000 + Math.floor(Math.random() * 300) * 60_000);
  when.setSeconds(0, 0);
  // The app formats times with its own locale (12- or 24-hour), which may differ from Node's.
  const hh = when.getHours();
  const mm = String(when.getMinutes()).padStart(2, "0");
  const shownTime = new RegExp(
    `(${String(hh).padStart(2, "0")}:${mm}|\\b0?${hh % 12 || 12}:${mm}\\s?[AP]M)`,
    "i",
  );
  const scheduled = await owner.request.post(`/api/v1/workspaces/${ws}/interviews`, {
    headers: { origin: BASE },
    data: {
      applicationId: target.applicationId,
      roundType: "final",
      scheduledAt: when.toISOString(),
      interviewerIds: [interviewerId],
      note: `${MARK} Created by the desktop end-to-end test.`,
    },
  });
  expect(scheduled.status(), await scheduled.text()).toBe(201);
  const interviewId = (await scheduled.json()).interview.id as string;

  const dir = await mkdtemp(join(tmpdir(), "kiviro-real-"));
  const wav = join(dir, "tone.wav");
  await writeFile(wav, toneWav());
  const urlFile = join(dir, "sign-in-url.txt");
  const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
  const app = await electron.launch({
    args: [join(dirname(fileURLToPath(import.meta.url)), "..", "..")],
    env: {
      ...(env as Record<string, string>),
      KIVIRO_API_URL: BASE,
      KIVIRO_REALTIME_URL: REALTIME,
      KIVIRO_USER_DATA: join(dir, "profile"),
      KIVIRO_E2E_SIGN_IN_URL_FILE: urlFile,
      KIVIRO_FAKE_MEDIA: "1",
      KIVIRO_FAKE_AUDIO_FILE: wav,
    },
    timeout: 120_000,
  });
  const page = await app.firstWindow({ timeout: 120_000 });

  try {
    // Sign-in: the app hands over the URL; the interviewer's browser completes it.
    await page.getByRole("button", { name: "Sign in with your browser" }).click();
    await expect
      .poll(() => readFile(urlFile, "utf8").catch(() => ""), { timeout: 30_000 })
      .toMatch(/\/desktop\/sign-in\?/);
    const web = await interviewer.newPage();
    await web.goto(await readFile(urlFile, "utf8"), { timeout: 300_000 });
    const deepLink = await web
      .locator('a[href^="kiviro://auth"]')
      .first()
      .getAttribute("href", { timeout: 120_000 });
    expect(deepLink).toMatch(/^kiviro:\/\/auth\?code=/);
    // What Windows does with a deep link while the app runs: a second instance's argv.
    await app.evaluate(({ app: electronApp }, url) => {
      electronApp.emit("second-instance", {}, ["kiviro", url], "");
    }, deepLink!);

    // Briefing → setup → consent → live.
    await page.getByRole("button", { name: "Show all upcoming" }).click({ timeout: 60_000 });
    // The list waits on the web app, which can be slow to compile a route on first use.
    await page
      .locator("li")
      .filter({ hasText: target.candidateName })
      .filter({ hasText: "Final ·" })
      .filter({ hasText: shownTime })
      .first()
      .click({ timeout: 180_000 })
      .catch(async (e) => {
        if (process.env.SHOTS_DIR)
          await page.screenshot({ path: join(process.env.SHOTS_DIR, "real-stack-failed.png") });
        throw e;
      });
    await page
      .getByRole("button", { name: "Set up capture" })
      .click({ timeout: 180_000 })
      .catch(async (e) => {
        if (process.env.SHOTS_DIR)
          await page.screenshot({ path: join(process.env.SHOTS_DIR, "real-stack-failed.png") });
        throw e;
      });
    await page.getByRole("radio", { name: /In person/ }).check({ timeout: 180_000 });
    await page.getByRole("button", { name: "Start the check" }).click();
    await expect(page.getByText("Passed", { exact: true })).toBeVisible({ timeout: 30_000 });
    await page.getByRole("button", { name: "The candidate agreed" }).click();
    const start = page.getByRole("button", { name: "Start", exact: true });
    // If this computer can't hide the window, acknowledge the warning (the self-check's job).
    const ack = page.getByRole("checkbox", { name: /I understand/ });
    if (await ack.isVisible().catch(() => false)) await ack.check();
    // First use of the consent route compiles it on the dev server.
    await expect(start).toBeEnabled({ timeout: 180_000 });
    await start.click();
    await expect(page.getByText(/Thanks for joining/)).toBeVisible({ timeout: 60_000 });
    await page.waitForTimeout(12_000); // a full 10 s recorder chunk, plus the final one at End

    // The dashboard sees the session live.
    const dash = await owner.newPage();
    // Load the interview page fully (the dev server can take a while to render it).
    const openDash = async () => {
      await dash.goto(`/app/northwind/interviews/${interviewId}`, { timeout: 300_000 });
      await dash.getByRole("heading", { level: 1 }).waitFor({ timeout: 240_000 });
    };
    await expect
      .poll(
        async () => {
          await openDash();
          return dash.getByText("In progress").count();
        },
        { timeout: 300_000, intervals: [15_000] },
      )
      .toBeGreaterThan(0);

    await page.getByRole("button", { name: "End" }).click();
    await expect(page.getByText(/Uploaded\. The copy on this computer was deleted\./)).toBeVisible({
      timeout: 120_000,
    });

    // The worker verifies the upload and completes the session; the recording plays.
    await expect
      .poll(
        async () => {
          await openDash();
          // The player loads the transcript after the page renders.
          await dash
            .getByRole("button", { name: "Play recording" })
            .waitFor({ timeout: 60_000 })
            .catch(() => undefined);
          return dash.getByRole("button", { name: "Play recording" }).count();
        },
        { timeout: 300_000, intervals: [15_000] },
      )
      .toBeGreaterThan(0);
    await expect(dash.getByText("Completed").first()).toBeVisible();
    await expect(dash.getByText(/Thanks for joining/).first()).toBeVisible();
    if (process.env.SHOTS_DIR)
      await dash.screenshot({
        path: join(process.env.SHOTS_DIR, "dashboard-after-desktop.png"),
        fullPage: true,
      });
  } catch (e) {
    if (process.env.SHOTS_DIR) {
      await page.screenshot({ path: join(process.env.SHOTS_DIR, "real-stack-failed.png") });
      for (const p of owner.pages())
        await p
          .screenshot({
            path: join(process.env.SHOTS_DIR, "real-stack-failed-web.png"),
            fullPage: true,
          })
          .catch(() => undefined);
    }
    throw e;
  }
  await app.close();
  await browser.close();
});
