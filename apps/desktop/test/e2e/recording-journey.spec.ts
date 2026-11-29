import { mkdtemp, readdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { basename, dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import {
  _electron as electron,
  chromium,
  expect,
  test,
  type Browser,
  type BrowserContext,
  type Page,
} from "@playwright/test";

/**
 * Real interview recordings through the desktop app (PAID, owner-requested, 29 Nov 2026).
 * Each WAV in RECORDINGS_DIR (24 kHz mono; `tech*.wav` and `hr*.wav`) is played in person on
 * one microphone, as a real room would sound: both voices, small talk, the interviewer
 * explaining or giving hints, feedback. Nobody presses I or C, so the AI labels the speakers
 * (ADR-031). Collected per recording: transcript, speaker labels, suggestions, the analysis,
 * the score, approval and the PDF. The audio never leaves this machine except to the speech
 * provider, and is never committed.
 *   KIVIRO_E2E_RECORDINGS=1 RECORDINGS_DIR=… SHOTS_DIR=… npx playwright test recording-journey
 */

const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REALTIME = process.env.KIVIRO_REALTIME_URL ?? "ws://localhost:4200/ws";
const PASSWORD = process.env.DEMO_PASSWORD ?? "demo-password-2026";
const OWNER = "owner@northwind.example.com";
const INTERVIEWER = "interviewer@northwind.example.com";
const MARK = "[e2e recording]";
const SHOTS = process.env.SHOTS_DIR;
const DIR = process.env.RECORDINGS_DIR ?? "";
const ONLY = process.env.RECORDINGS_ONLY?.split(",");

test.skip(process.env.KIVIRO_E2E_RECORDINGS !== "1", "paid: KIVIRO_E2E_RECORDINGS=1");
// Each recording stands alone: one failing doesn't skip the rest.
test.describe.configure({ mode: "default" });

async function signedIn(browser: Browser, email: string): Promise<BrowserContext> {
  const ctx = await browser.newContext({ baseURL: BASE });
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await ctx.request.post("/api/auth/sign-in/email", {
      headers: { origin: BASE },
      data: { email, password: PASSWORD },
    });
    if (res.ok()) return ctx;
    if (res.status() !== 429) throw new Error(`sign-in ${res.status()}`);
    await new Promise((r) => setTimeout(r, 15_000));
  }
  throw new Error("sign-in stayed rate-limited");
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}

/** A fresh interview for a role that matches the recording (engineering or product). */
async function schedule(owner: BrowserContext, kind: "tech" | "hr", name: string) {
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
    roleTitle: string;
    status: string;
    note: string | null;
  }[];
  for (const old of list.filter((i) => i.note?.startsWith(MARK) && i.status === "scheduled"))
    await owner.request.post(`/api/v1/workspaces/${ws}/interviews/${old.id}/cancel`, {
      headers: { origin: BASE },
    });
  const fits = (t: string) =>
    kind === "tech" ? /engineer|analyst/i.test(t) : /product|manager/i.test(t);
  const target =
    list.find((i) => !i.note?.startsWith("[e2e") && fits(i.roleTitle)) ??
    list.find((i) => !i.note?.startsWith("[e2e"))!;
  const when = new Date(Date.now() + 4 * 3_600_000 + Math.floor(Math.random() * 900) * 60_000);
  when.setSeconds(0, 0);
  const hh = when.getHours();
  const mm = String(when.getMinutes()).padStart(2, "0");
  const shownTime = new RegExp(
    `(${String(hh).padStart(2, "0")}:${mm}|\\b0?${hh % 12 || 12}:${mm}\\s?[AP]M)`,
    "i",
  );
  const res = await owner.request.post(`/api/v1/workspaces/${ws}/interviews`, {
    headers: { origin: BASE },
    data: {
      applicationId: target.applicationId,
      roundType: kind === "tech" ? "technical" : "behavioural",
      scheduledAt: when.toISOString(),
      interviewerIds: [interviewerId],
      note: `${MARK} ${name}`,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return {
    ws,
    interviewId: (await res.json()).interview.id as string,
    candidateName: target.candidateName,
    roleTitle: target.roleTitle,
    shownTime,
  };
}

/** Seconds of audio in a 24 kHz mono PCM16 WAV. */
const wavSeconds = (bytes: Buffer) => (bytes.length - 44) / 2 / 24_000;

const files = DIR
  ? (await readdir(DIR).catch(() => [] as string[]))
      .filter((f) => /^(tech|hr|ar)\d+\.wav$/.test(f))
      .filter((f) => !ONLY || ONLY.includes(basename(f, ".wav")))
      .sort()
  : [];

for (const file of files) {
  const name = basename(file, ".wav");
  // Arabic recordings (ar*) are technical interviews.
  const kind = name.startsWith("hr") ? "hr" : "tech";
  test(`recording: ${name}`, async () => {
    const wav = await readFile(join(DIR, file));
    const seconds = wavSeconds(wav);
    test.setTimeout((seconds + 1_200) * 1000);
    const browser = await chromium.launch({ channel: process.env.PW_CHANNEL });
    const owner = await signedIn(browser, OWNER);
    const interviewer = await signedIn(browser, INTERVIEWER);
    const iv = await schedule(owner, kind, name);
    const dir = await mkdtemp(join(tmpdir(), "kiviro-rec-"));
    const urlFile = join(dir, "sign-in-url.txt");
    const { ELECTRON_RUN_AS_NODE: _drop, ...procEnv } = process.env;
    const app = await electron.launch({
      args: [join(dirname(fileURLToPath(import.meta.url)), "..", "..")],
      env: {
        ...(procEnv as Record<string, string>),
        KIVIRO_API_URL: BASE,
        KIVIRO_REALTIME_URL: REALTIME,
        KIVIRO_USER_DATA: join(dir, "profile"),
        KIVIRO_E2E_SIGN_IN_URL_FILE: urlFile,
        KIVIRO_FAKE_MEDIA: "1",
        KIVIRO_FAKE_AUDIO_FILE: join(DIR, file),
      },
      timeout: 120_000,
    });
    const page = await app.firstWindow({ timeout: 120_000 });
    const result: Record<string, unknown> = {
      name,
      kind,
      seconds: Math.round(seconds),
      interviewId: iv.interviewId,
      role: iv.roleTitle,
    };
    try {
      // Back-to-back launches can leave the new window behind the last one: show and focus it,
      // and try the click once more if the first doesn't land.
      await app.evaluate(({ BrowserWindow }) => {
        const w = BrowserWindow.getAllWindows()[0];
        w?.show();
        w?.focus();
      });
      const signIn = page.getByRole("button", { name: "Sign in with your browser" });
      await signIn.click({ timeout: 30_000 }).catch(async () => {
        await page.reload();
        await signIn.click({ timeout: 60_000 });
      });
      await expect
        .poll(() => readFile(urlFile, "utf8").catch(() => ""), { timeout: 30_000 })
        .toMatch(/\/desktop\/sign-in\?/);
      const web = await interviewer.newPage();
      // One retry: on a long run the first load can stall while the machine is busy.
      const signInUrl = await readFile(urlFile, "utf8");
      await web
        .goto(signInUrl, { timeout: 120_000 })
        .catch(() => web.goto(signInUrl, { timeout: 180_000 }));
      const deepLink = await web
        .locator('a[href^="kiviro://auth"]')
        .first()
        .getAttribute("href", { timeout: 120_000 });
      await app.evaluate(({ app: electronApp }, url) => {
        electronApp.emit("second-instance", {}, ["kiviro", url], "");
      }, deepLink!);

      await page.getByRole("button", { name: "Show all upcoming" }).click({ timeout: 60_000 });
      await page
        .locator("li")
        .filter({ hasText: iv.candidateName })
        .filter({ hasText: iv.shownTime })
        .first()
        .click({ timeout: 180_000 });
      await page.getByRole("button", { name: "Set up capture" }).click({ timeout: 180_000 });
      await page.getByRole("radio", { name: /In person/ }).check({ timeout: 180_000 });
      await page.getByRole("button", { name: "Start the check" }).click();
      await expect(page.getByText("Passed", { exact: true }).first()).toBeVisible({
        timeout: 60_000,
      });
      const agree = page.getByRole("button", { name: "The candidate agreed" });
      if (await agree.isVisible().catch(() => false)) await agree.click();
      else await page.getByRole("button", { name: /candidate was told/i }).click();
      const ack = page.getByRole("checkbox", { name: /I understand/ });
      if (await ack.isVisible().catch(() => false)) await ack.check();
      const start = page.getByRole("button", { name: "Start", exact: true });
      await expect(start).toBeEnabled({ timeout: 180_000 });
      await start.click();
      const t0 = Date.now();
      // One pass of the recording (Chromium loops the file), then the copilot's last turn.
      await page.waitForTimeout(Math.max(0, t0 + (seconds + 15) * 1000 - Date.now()));
      await shot(page, `${name}-live`);
      const cards = page.locator("article[data-suggestion-id]");
      const texts = await cards.allInnerTexts();
      result.suggestionsShown = texts.length;
      result.suggestionTypes = texts.reduce<Record<string, number>>((acc, t) => {
        const type = t.split("\n")[0] ?? "";
        acc[type] = (acc[type] ?? 0) + 1;
        return acc;
      }, {});
      await page.getByRole("button", { name: "End" }).click();
      await expect(page.getByText(/ended/).first()).toBeVisible({ timeout: 180_000 });

      // The analysis, the AI score (ADR-030), approval and the PDF.
      const dash = await owner.newPage();
      const review = `/app/northwind/interviews/${iv.interviewId}/review`;
      let state = "waiting";
      const deadline = Date.now() + 900_000;
      while (Date.now() < deadline) {
        await dash.goto(review, { timeout: 300_000 });
        await dash.getByRole("heading", { level: 1 }).waitFor({ timeout: 240_000 });
        const text = await dash.locator("body").innerText();
        if (/Approve report|Approved/.test(text)) state = "ready";
        else if (/didn't finish/.test(text)) {
          state = `failed: ${(text.match(/didn't finish\.([^\n]*)/) ?? [])[1]?.trim() ?? ""}`;
        } else if (/Run analysis/.test(text))
          await dash.getByRole("button", { name: "Run analysis" }).click();
        if (state !== "waiting") break;
        await dash.waitForTimeout(20_000);
      }
      result.analysis = state;
      await shot(dash, `${name}-review`);
      if (state === "ready") {
        const text = await dash.locator("body").innerText();
        // The ring's value, after "n of m ratings confirmed" (a number or "Insufficient evidence").
        result.score =
          (text.match(/ratings confirmed\s+(\d{1,3}|Insufficient evidence)/) ?? [])[1] ?? null;
        result.answersJudged = (
          text.match(/\b(Correct|Partially correct|Incorrect|Unclear|Not applicable)\b/g) ?? []
        ).length;
        await dash
          .getByRole("button", { name: /Approve report/ })
          .first()
          .click();
        await expect(dash.getByText("Approved").first()).toBeVisible({ timeout: 60_000 });
        const pdf = await owner.request.get(
          `/api/v1/workspaces/${iv.ws}/interviews/${iv.interviewId}/report-pdf`,
        );
        result.pdf = pdf.status();
      }
    } catch (e) {
      result.error = String(e).slice(0, 300);
      await shot(page, `${name}-failed`).catch(() => undefined);
      throw e;
    } finally {
      console.warn(`recording result: ${JSON.stringify(result)}`);
      if (SHOTS)
        await writeFile(join(SHOTS, `${name}-result.json`), JSON.stringify(result, null, 2));
      await app.close().catch(() => undefined);
      await browser.close();
    }
  });
}
