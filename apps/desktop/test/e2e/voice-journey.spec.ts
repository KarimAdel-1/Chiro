import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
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
 * The whole interview journey with generated voices (PAID, owner-requested, 29 Nov 2026):
 * a spoken, mixed-language interview (English, Spanish, Arabic) played into the real desktop
 * app through Chromium's fake devices, real transcription and the live copilot, then the
 * worker's analysis, the AI score (ADR-030), approval and the PDF. Once in person (one
 * microphone, the interviewer marks who speaks) and once as a video call (the interviewer on
 * the microphone, the candidate on the call's audio).
 *
 * Needs the local stack with AI on (web, realtime, worker, `pnpm db:seed`) and the desktop app
 * built (`node build.mjs`). Runs only with KIVIRO_E2E_VOICE=1:
 *   KIVIRO_E2E_VOICE=1 SHOTS_DIR=… npx playwright test voice-journey
 */

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const BASE = process.env.BASE_URL ?? "http://localhost:3000";
const REALTIME = process.env.KIVIRO_REALTIME_URL ?? "ws://localhost:4200/ws";
const PASSWORD = process.env.DEMO_PASSWORD ?? "demo-password-2026";
const OWNER = "owner@northwind.example.com";
const INTERVIEWER = "interviewer@northwind.example.com";
const MARK = "[e2e voice]";
const SHOTS = process.env.SHOTS_DIR;
const RATE = 24_000;

test.skip(process.env.KIVIRO_E2E_VOICE !== "1", "paid: KIVIRO_E2E_VOICE=1 with the local stack");
test.setTimeout(1_800_000);

/** The repository's .env (the OpenAI key and the speech model), without printing it. */
async function rootEnv(): Promise<Record<string, string>> {
  const text = await readFile(join(ROOT, ".env"), "utf8").catch(() => "");
  return Object.fromEntries(
    text
      .split(/\r?\n/)
      .filter((l) => /^[A-Z0-9_]+=/.test(l))
      .map((l) => [l.slice(0, l.indexOf("=")), l.slice(l.indexOf("=") + 1).trim()]),
  );
}

type Line = { who: "interviewer" | "candidate"; text: string };

/** A fictional interview. The second answer is Spanish, the third question and answer Arabic. */
const SCRIPT: Line[] = [
  {
    who: "interviewer",
    text: "Thanks for joining. Can you tell me about a service you scaled recently?",
  },
  {
    who: "candidate",
    text: "Sure. Last year I moved our order service to read replicas and put a RabbitMQ queue in front of the payment calls. Peak traffic went up about four times without new incidents.",
  },
  { who: "interviewer", text: "How did you know the change worked?" },
  {
    who: "candidate",
    text: "Medimos la latencia p95 y la tasa de errores antes y después. La latencia del checkout bajó de unos ochocientos a trescientos milisegundos.",
  },
  { who: "interviewer", text: "هل يمكنك أن تحدثني عن حادثة في بيئة الإنتاج تعاملت معها؟" },
  {
    who: "candidate",
    text: "في إحدى الليالي توقف عامل الدفع عن استهلاك الرسائل. اتضح أن عملية نشر غيّرت اسم الطابور، فتراجعت عن النشر أولاً ثم أضفنا فحصاً في خط النشر.",
  },
];

const VOICE = { interviewer: "cedar", candidate: "marin" } as const;
const GAP_S = 2.2;

/** 24 kHz mono PCM16 for one line, cached outside the repository. */
async function speak(env: Record<string, string>, line: Line): Promise<Buffer> {
  const model = env.TTS_MODEL || "gpt-4o-mini-tts";
  const dir = join(tmpdir(), "kiviro-voice-journey");
  await mkdir(dir, { recursive: true });
  const key = createHash("sha256").update(`${model}|${VOICE[line.who]}|${line.text}`).digest("hex");
  const file = join(dir, `${key.slice(0, 16)}.pcm`);
  const cached = await readFile(file).catch(() => null);
  if (cached) return cached;
  const res = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: { authorization: `Bearer ${env.OPENAI_API_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({
      model,
      voice: VOICE[line.who],
      input: line.text,
      response_format: "pcm",
      instructions:
        line.who === "candidate"
          ? "A job candidate answering naturally in a live interview, relaxed pace."
          : "An interviewer asking a question clearly and warmly.",
    }),
  });
  if (!res.ok) throw new Error(`speech ${res.status}`);
  const pcm = Buffer.from(await res.arrayBuffer());
  await writeFile(file, pcm);
  return pcm;
}

const silence = (s: number) => Buffer.alloc(Math.round(s * RATE) * 2);
const seconds = (pcm: Buffer) => pcm.length / 2 / RATE;

function wav(pcm: Buffer): Buffer {
  const head = Buffer.alloc(44);
  head.write("RIFF", 0);
  head.writeUInt32LE(36 + pcm.length, 4);
  head.write("WAVEfmt ", 8);
  head.writeUInt32LE(16, 16);
  head.writeUInt16LE(1, 20);
  head.writeUInt16LE(1, 22);
  head.writeUInt32LE(RATE, 24);
  head.writeUInt32LE(RATE * 2, 28);
  head.writeUInt16LE(2, 32);
  head.writeUInt16LE(16, 34);
  head.write("data", 36);
  head.writeUInt32LE(pcm.length, 40);
  return Buffer.concat([head, pcm]);
}

/**
 * The tracks: in person, everything on the microphone; on a video call, the interviewer on the
 * microphone and the candidate on the call, each silent while the other speaks. The schedule
 * (seconds from the start) tells the in-person test when to mark who's speaking.
 */
async function tracks(env: Record<string, string>) {
  const lead = silence(1.5);
  const mic: Buffer[] = [lead];
  const call: Buffer[] = [lead];
  const room: Buffer[] = [lead];
  const schedule: { who: Line["who"]; from: number; to: number }[] = [];
  let t = seconds(lead);
  for (const line of SCRIPT) {
    const pcm = await speak(env, line);
    const gap = silence(GAP_S);
    const quiet = silence(seconds(pcm));
    room.push(pcm, gap);
    if (line.who === "interviewer") (mic.push(pcm, gap), call.push(quiet, gap));
    else (call.push(pcm, gap), mic.push(quiet, gap));
    schedule.push({ who: line.who, from: t, to: t + seconds(pcm) });
    t += seconds(pcm) + GAP_S;
  }
  // A long pause before Chromium loops the file, so the copilot gets its turn.
  const tail = silence(30);
  return {
    room: wav(Buffer.concat([...room, tail])),
    mic: wav(Buffer.concat([...mic, tail])),
    call: wav(Buffer.concat([...call, tail])),
    schedule,
    length: t,
  };
}

async function signedIn(browser: Browser, email: string): Promise<BrowserContext> {
  const ctx = await browser.newContext({ baseURL: BASE, acceptDownloads: true });
  // The auth API sets the session cookie in this context. Sign-ins are rate-limited per
  // address, so wait and retry on 429.
  for (let attempt = 0; attempt < 8; attempt++) {
    const res = await ctx.request.post("/api/auth/sign-in/email", {
      headers: { origin: BASE },
      data: { email, password: PASSWORD },
    });
    if (res.ok()) return ctx;
    if (res.status() !== 429) throw new Error(`sign-in ${res.status()}: ${await res.text()}`);
    await new Promise((r) => setTimeout(r, 15_000));
  }
  throw new Error("sign-in stayed rate-limited");
}

async function shot(page: Page, name: string) {
  if (SHOTS) await page.screenshot({ path: join(SHOTS, `${name}.png`), fullPage: true });
}

/** Schedules a fresh interview for the interviewer; returns what the desktop list shows. */
async function schedule(owner: BrowserContext) {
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
  for (const old of list.filter((i) => i.note?.startsWith(MARK) && i.status === "scheduled"))
    await owner.request.post(`/api/v1/workspaces/${ws}/interviews/${old.id}/cancel`, {
      headers: { origin: BASE },
    });
  const target = list.find((i) => !i.note?.startsWith("[e2e"))!;
  const when = new Date(Date.now() + 3 * 3_600_000 + Math.floor(Math.random() * 600) * 60_000);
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
      roundType: "technical",
      scheduledAt: when.toISOString(),
      interviewerIds: [interviewerId],
      note: `${MARK} Created by the voice journey test.`,
    },
  });
  expect(res.status(), await res.text()).toBe(201);
  return {
    ws,
    interviewId: (await res.json()).interview.id as string,
    candidateName: target.candidateName,
    shownTime,
  };
}

for (const mode of ["in_person", "video_call"] as const) {
  test(`voice journey: ${mode}`, async () => {
    const env = await rootEnv();
    expect(env.OPENAI_API_KEY, "OPENAI_API_KEY in .env").toBeTruthy();
    const audio = await tracks(env);
    const browser = await chromium.launch({ channel: process.env.PW_CHANNEL });
    const owner = await signedIn(browser, OWNER);
    const interviewer = await signedIn(browser, INTERVIEWER);
    const iv = await schedule(owner);

    const dir = await mkdtemp(join(tmpdir(), "kiviro-voice-"));
    const micFile = join(dir, "mic.wav");
    const callFile = join(dir, "call.wav");
    await writeFile(micFile, mode === "in_person" ? audio.room : audio.mic);
    await writeFile(callFile, audio.call);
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
        KIVIRO_FAKE_AUDIO_FILE: micFile,
        KIVIRO_FAKE_SYSTEM_AUDIO_FILE: callFile,
      },
      timeout: 120_000,
    });
    const page = await app.firstWindow({ timeout: 120_000 });
    const result: Record<string, unknown> = { mode };
    try {
      // Sign in through the browser and the kiviro:// link.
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
      await app.evaluate(({ app: electronApp }, url) => {
        electronApp.emit("second-instance", {}, ["kiviro", url], "");
      }, deepLink!);

      // Briefing → capture setup → consent → live.
      await page.getByRole("button", { name: "Show all upcoming" }).click({ timeout: 60_000 });
      await page
        .locator("li")
        .filter({ hasText: iv.candidateName })
        .filter({ hasText: iv.shownTime })
        .first()
        .click({ timeout: 180_000 });
      await page.getByRole("button", { name: "Set up capture" }).click({ timeout: 180_000 });
      await page
        .getByRole("radio", { name: mode === "in_person" ? /In person/ : /Video call/ })
        .check({ timeout: 180_000 });
      await page.getByRole("button", { name: "Start the check" }).click();
      await expect(page.getByText("Passed", { exact: true }).first()).toBeVisible({
        timeout: 60_000,
      });
      await shot(page, `${mode}-1-check`);
      const agree = page.getByRole("button", { name: "The candidate agreed" });
      if (await agree.isVisible().catch(() => false)) await agree.click();
      else await page.getByRole("button", { name: /candidate was told/i }).click();
      const ack = page.getByRole("checkbox", { name: /I understand/ });
      if (await ack.isVisible().catch(() => false)) await ack.check();
      const start = page.getByRole("button", { name: "Start", exact: true });
      await expect(start).toBeEnabled({ timeout: 180_000 });
      await start.click();
      const t0 = Date.now();

      // In person: mark who speaks, the way an interviewer presses I and C. Each line's
      // transcript arrives about a second after it ends, so the mark covers that too.
      if (mode === "in_person") {
        for (const s of audio.schedule) {
          const at = t0 + (s.from - 0.3) * 1000;
          await page.waitForTimeout(Math.max(0, at - Date.now()));
          await page.keyboard.press(s.who === "interviewer" ? "I" : "C");
        }
      }
      // Let one pass of the interview play, then give the copilot its turn.
      await page.waitForTimeout(Math.max(0, t0 + (audio.length + 20) * 1000 - Date.now()));
      await shot(page, `${mode}-2-live`);

      const body = await page.locator("body").innerText();
      result.transcriptEnglish = /rabbit\s?mq|replica/i.test(body);
      result.transcriptSpanish = /latencia|milisegundos|errores/i.test(body);
      result.transcriptArabic = /[؀-ۿ]{3,}/.test(body);
      const cards = page.locator("article[data-suggestion-id]");
      result.suggestions = await cards.count();
      result.suggestionTexts = (await cards.allInnerTexts()).map((t) => t.slice(0, 160));
      result.suggestionLanguages = (await cards.allInnerTexts()).map((t) =>
        /[؀-ۿ]/.test(t) ? "ar" : /\b(el|la|los|las|qué|cómo|usted)\b/i.test(t) ? "es" : "en",
      );
      expect(result.transcriptEnglish, "English answer transcribed").toBe(true);
      expect(result.transcriptSpanish, "Spanish answer transcribed").toBe(true);
      expect(result.transcriptArabic, "Arabic transcribed").toBe(true);
      expect(result.suggestions as number, "live suggestions shown").toBeGreaterThan(0);

      // End: the session syncs (recording on or off) and completes.
      await page.getByRole("button", { name: "End" }).click();
      await expect(page.getByText(/ended/).first()).toBeVisible({ timeout: 180_000 });
      await shot(page, `${mode}-3-ended`);

      // The worker analyses it; the AI's score shows straight away (ADR-030).
      const dash = await owner.newPage();
      const review = `/app/northwind/interviews/${iv.interviewId}/review`;
      let state = "";
      await expect
        .poll(
          async () => {
            await dash.goto(review, { timeout: 300_000 });
            await dash.getByRole("heading", { level: 1 }).waitFor({ timeout: 240_000 });
            const text = await dash.locator("body").innerText();
            state = /Approve report|Approved/.test(text)
              ? "ready"
              : /didn't finish/.test(text)
                ? "failed"
                : "waiting";
            if (state === "waiting" && /Run analysis/.test(text))
              await dash.getByRole("button", { name: "Run analysis" }).click();
            return state;
          },
          { timeout: 900_000, intervals: [20_000] },
        )
        .not.toBe("waiting");
      await shot(dash, `${mode}-4-review`);
      expect(state, "analysis finished").toBe("ready");
      const reviewText = await dash.locator("body").innerText();
      result.answersReviewed = (
        reviewText.match(/Correct|Partially correct|Incorrect|Unclear/g) ?? []
      ).length;
      result.scoreShown = !/Insufficient evidence/.test(
        reviewText.split("Competency ratings")[0] ?? "",
      );

      // A person approves (one click), then the PDF downloads.
      const approve = dash.getByRole("button", { name: /Approve report/ }).first();
      await expect(approve).toBeEnabled({ timeout: 30_000 });
      await approve.click();
      await expect(dash.getByText("Approved").first()).toBeVisible({ timeout: 60_000 });
      const pdf = await owner.request.get(
        `/api/v1/workspaces/${iv.ws}/interviews/${iv.interviewId}/report-pdf`,
      );
      result.pdfStatus = pdf.status();
      result.pdfBytes = (await pdf.body()).length;
      expect(pdf.status()).toBe(200);
      await shot(dash, `${mode}-5-approved`);
    } catch (e) {
      await shot(page, `${mode}-failed-app`).catch(() => undefined);
      for (const p of owner.pages()) await shot(p, `${mode}-failed-web`).catch(() => undefined);
      throw e;
    } finally {
      console.warn(`voice journey result: ${JSON.stringify(result, null, 2)}`);
      if (SHOTS)
        await writeFile(join(SHOTS, `${mode}-result.json`), JSON.stringify(result, null, 2));
      await app.close().catch(() => undefined);
      await browser.close();
    }
  });
}
