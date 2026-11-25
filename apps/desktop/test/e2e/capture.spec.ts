import { mkdtemp, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, expect, test } from "@playwright/test";
import { startStubApi, type StubApi } from "./stub-api";

/**
 * Spec 06 task 23 end to end in Electron, against the stub API and a stub realtime service:
 * in person, Chromium's fake microphone plays a generated tone pattern. The audio check passes,
 * Start stays disabled until consent, the fixture transcription (fake token) produces segments
 * that reach the realtime service as text, and End ends the session. Nothing reaches a provider.
 */

/** 16-bit mono WAV: 2.5 s tone, 0.8 s silence, 1.5 s tone, 0.8 s silence (looped by Chromium). */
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

let api: StubApi;
test.beforeEach(async () => {
  api = await startStubApi();
});
test.afterEach(async () => {
  await api.close();
});

async function launch(extra: Record<string, string> = {}) {
  const dir = await mkdtemp(join(tmpdir(), "kiviro-cap-"));
  const wav = join(dir, "tone.wav");
  await writeFile(wav, toneWav());
  const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
  const app = await electron.launch({
    args: [join(dirname(fileURLToPath(import.meta.url)), "..", "..")],
    env: {
      ...(env as Record<string, string>),
      KIVIRO_API_URL: api.url,
      KIVIRO_REALTIME_URL: api.realtimeUrl,
      KIVIRO_USER_DATA: join(dir, "profile"),
      KIVIRO_E2E_FOLLOW_SIGN_IN: "1",
      KIVIRO_FAKE_MEDIA: "1",
      KIVIRO_FAKE_AUDIO_FILE: wav,
      ...extra,
    },
  });
  const page = await app.firstWindow();
  await page.getByRole("button", { name: "Sign in with your browser" }).click();
  await page.getByText("Maya Okafor").click();
  await page.getByRole("button", { name: "Set up capture" }).click();
  await page.getByRole("radio", { name: /In person/ }).check();
  await page.getByRole("button", { name: "Start the check" }).click();
  await expect(page.getByText("Passed", { exact: true })).toBeVisible({ timeout: 20_000 });
  return { app, page, dir };
}

/** Content protection of the app's window, read in main (Req 10.2). */
const protectedNow = (app: Awaited<ReturnType<typeof launch>>["app"]) =>
  app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()
      .find((w) => w.isVisible())!
      .isContentProtected(),
  );

test("a failed screen-share self-check blocks Start until acknowledged", async () => {
  const { app, page } = await launch({ KIVIRO_E2E_PROTECTION: "fail" });
  const start = page.getByRole("button", { name: "Start", exact: true });
  await page.getByRole("button", { name: "The candidate agreed" }).click();
  await expect(page.getByText(/can.t hide its window from screen sharing/)).toBeVisible();
  await expect(start).toBeDisabled();
  await page.getByRole("checkbox", { name: /I understand/ }).check();
  await expect(start).toBeEnabled();
  await start.click();
  await page.getByRole("button", { name: "End" }).click();
  await expect(page.getByText(/ended/)).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => api.seen.records.length, { timeout: 20_000 }).toBe(1);
  expect(api.seen.records[0]).toMatchObject({ screenShareWarningAcknowledged: true });
  await app.close();
});

test("in person: audio check, consent, live transcript, End", async () => {
  const dir = await mkdtemp(join(tmpdir(), "kiviro-cap-"));
  const wav = join(dir, "tone.wav");
  await writeFile(wav, toneWav());
  const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
  const app = await electron.launch({
    args: [join(dirname(fileURLToPath(import.meta.url)), "..", "..")],
    env: {
      ...(env as Record<string, string>),
      KIVIRO_API_URL: api.url,
      KIVIRO_REALTIME_URL: api.realtimeUrl,
      KIVIRO_USER_DATA: join(dir, "profile"),
      KIVIRO_E2E_FOLLOW_SIGN_IN: "1",
      KIVIRO_FAKE_MEDIA: "1",
      KIVIRO_FAKE_AUDIO_FILE: wav,
    },
  });
  const errors: string[] = [];
  const page = await app.firstWindow();
  page.on("pageerror", (e) => errors.push(String(e)));
  const shot = (name: string) =>
    process.env.SHOTS_DIR
      ? page.screenshot({ path: join(process.env.SHOTS_DIR, `desktop-${name}.png`) })
      : Promise.resolve(Buffer.alloc(0));

  await page.getByRole("button", { name: "Sign in with your browser" }).click();
  await page.getByText("Maya Okafor").click();
  await page.getByRole("button", { name: "Set up capture" }).click();
  await page.getByRole("radio", { name: /In person/ }).check();
  const start = page.getByRole("button", { name: "Start", exact: true });
  await expect(start).toBeDisabled();
  // Hidden from screen sharing before consent too (D32).
  expect(await protectedNow(app)).toBe(true);

  await page.getByRole("button", { name: "Start the check" }).click();
  await expect(page.getByText("Passed", { exact: true })).toBeVisible({ timeout: 20_000 });
  // The check sent nothing anywhere: no session, token or realtime traffic yet.
  expect(api.seen.posts.filter((p) => !p.includes("/desktop/auth/"))).toEqual([]);
  await expect(start).toBeDisabled();
  // The pass sticks: later quiet moments don't undo it.
  await page.waitForTimeout(1500);
  await expect(page.getByText("Passed", { exact: true })).toBeVisible();
  await shot("setup");

  await page.getByRole("button", { name: "The candidate agreed" }).click();
  await expect(page.getByText("The candidate agreed.")).toBeVisible();
  // Whether this computer can hide the window depends on the machine and what's on screen; the
  // warning gate itself is covered by the forced-failure test above.
  const ack = page.getByRole("checkbox", { name: /I understand/ });
  if (await ack.isVisible().catch(() => false)) await ack.check();
  await expect(start).toBeEnabled();
  await start.click();

  await expect(page.getByRole("button", { name: "End" })).toBeVisible();
  await expect(page.getByText(/Thanks for joining/)).toBeVisible({ timeout: 20_000 });
  await expect.poll(() => api.seen.segments.length, { timeout: 20_000 }).toBeGreaterThan(0);
  expect(api.seen.segments[0]).toMatchObject({ seq: 1 });
  await expect(page.getByText("Speaker?").first()).toBeVisible();
  // In person: one key marks the candidate as speaking; new lines get that speaker (D29 manual).
  await page.keyboard.press("c");
  await expect(page.getByRole("button", { name: /Maya Okafor/ })).toHaveAttribute(
    "aria-pressed",
    "true",
  );
  await expect
    .poll(() => api.seen.segments.some((x) => x.speaker === "candidate"), { timeout: 20_000 })
    .toBe(true);
  await expect(page.getByText("Recording", { exact: true })).toBeVisible();
  await shot("live");

  // Keyboard only (Req 20.1): A marks the open suggestion asked, F flags the moment.
  await expect(page.getByText("How have you run PostgreSQL in production?")).toBeVisible();
  await page.keyboard.press("a");
  await page.keyboard.press("f");
  await expect
    .poll(() => api.seen.actions.map((a) => `${a.type}:${a.action ?? a.kind}`), { timeout: 10_000 })
    .toEqual(["suggestion.action:asked", "note.add:flag"]);
  await expect(page.getByRole("button", { name: "Flag moment · 1" })).toBeVisible();
  // Term explanation by keyboard (Req 22.1).
  await page.getByRole("button", { name: "Explain a term" }).click();
  await page.getByRole("textbox", { name: "Term to explain" }).fill("WAL");
  await page.keyboard.press("Enter");
  await expect(page.getByText("a short plain explanation.")).toBeVisible();

  // Content protection: on in the live window, as everywhere in the app (D32).
  expect(await protectedNow(app)).toBe(true);

  // Pause and resume with the keyboard only (Req 12.1, 25.3).
  await page.getByRole("button", { name: "Pause" }).focus();
  await page.keyboard.press("Enter");
  await expect(page.getByText(/nothing is recorded or transcribed/)).toBeVisible();
  await page.getByRole("button", { name: "Resume" }).focus();
  await page.keyboard.press("Space");
  await expect(page.getByText("Recording", { exact: true })).toBeVisible();

  // Compact mode: narrow and always on top.
  await page.getByRole("button", { name: "Compact" }).click();
  const compact = await app.evaluate(({ BrowserWindow }) => {
    const w = BrowserWindow.getAllWindows().find((x) => x.isVisible())!;
    return { width: w.getBounds().width, onTop: w.isAlwaysOnTop() };
  });
  expect(compact).toEqual({ width: 420, onTop: true });
  await shot("compact");
  await page.getByRole("button", { name: "Expand" }).click();

  await page.getByRole("button", { name: "End" }).click();
  // End & sync.
  await expect(page.getByText(/Interview with Maya Okafor ended/)).toBeVisible({ timeout: 20_000 });
  await expect(page.getByText(/Uploaded\. The copy on this computer was deleted\./)).toBeVisible({
    timeout: 30_000,
  });
  expect(await protectedNow(app)).toBe(true);
  await shot("ended");
  expect(api.seen.posts.some((p) => p.endsWith("/end"))).toBe(true);
  expect(api.seen.posts.some((p) => p.endsWith("/consents"))).toBe(true);
  // End & sync: the record, then the encrypted local chunks decrypted and uploaded; the local
  // copy goes once the server confirms.
  await expect.poll(() => api.seen.records.length, { timeout: 20_000 }).toBe(1);
  await expect.poll(() => api.seen.stored.size, { timeout: 30_000 }).toBeGreaterThan(0);
  const first = api.seen.stored.get("mic/0")!;
  expect(first.subarray(0, 4).toString("hex")).toBe("1a45dfa3"); // a WebM (EBML) header
  expect(api.seen.records[0]).toMatchObject({ captureMode: "in_person" });
  expect((api.seen.records[0] as { pauses: unknown[] }).pauses).toHaveLength(1);
  expect(api.seen.events).toEqual(expect.arrayContaining(["started", "paused", "resumed"]));
  await expect
    .poll(async () => (await readdir(join(dir, "profile", "sessions")).catch(() => [])).length, {
      timeout: 30_000,
    })
    .toBe(0);
  expect(errors).toEqual([]);
  await app.close();
});
