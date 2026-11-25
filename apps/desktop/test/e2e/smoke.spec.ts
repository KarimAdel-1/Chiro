import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, expect, test } from "@playwright/test";
import { INTERVIEW, startStubApi, TOKEN, WS, type StubApi } from "./stub-api";

/**
 * Spec 06 task 22.5: the built app against a stubbed API. Sign in (PKCE through the stub's
 * sign-in redirect), Today, a briefing, Settings and sign-out; the page has no Node, can't
 * navigate away and never holds the token. SHOTS_DIR saves screenshots for the dev log.
 */

let api: StubApi;
test.beforeAll(async () => {
  api = await startStubApi();
});
test.afterAll(async () => {
  await api.close();
});

test("sign in, Today, briefing, settings and sign-out", async () => {
  // The IDE's integrated terminal sets this, and it turns Electron into plain Node.
  const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
  const app = await electron.launch({
    args: [join(dirname(fileURLToPath(import.meta.url)), "..", "..")],
    env: {
      ...(env as Record<string, string>),
      KIVIRO_API_URL: api.url,
      KIVIRO_USER_DATA: await mkdtemp(join(tmpdir(), "kiviro-e2e-")),
      KIVIRO_E2E_FOLLOW_SIGN_IN: "1",
    },
  });
  const errors: string[] = [];
  const page = await app.firstWindow();
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => {
    if (m.type() === "error") errors.push(m.text());
  });
  const shot = (name: string) =>
    process.env.SHOTS_DIR
      ? page.screenshot({ path: join(process.env.SHOTS_DIR, `desktop-${name}.png`) })
      : Promise.resolve(Buffer.alloc(0));

  await expect(page.getByRole("heading", { name: "Sign in to Kiviro" })).toBeVisible();
  await shot("sign-in");

  // No Node, no token, nothing but the two bridge functions.
  const surface = await page.evaluate(() => ({
    require: typeof (globalThis as { require?: unknown }).require,
    process: typeof (globalThis as { process?: unknown }).process,
    bridge: Object.keys(window.kiviro).sort(),
  }));
  expect(surface).toEqual({ require: "undefined", process: "undefined", bridge: ["invoke", "on"] });
  expect(await page.evaluate(() => window.kiviro.invoke("fs:read", {}))).toMatchObject({
    ok: false,
  });

  await page.getByRole("button", { name: "Sign in with your browser" }).click();
  await expect(page.getByText("Maya Okafor")).toBeVisible();
  await expect(page.getByText("Northwind")).toBeVisible();
  await shot("today");

  const stored = await page.evaluate(() =>
    JSON.stringify({ l: { ...localStorage }, s: { ...sessionStorage }, c: document.cookie }),
  );
  expect(stored).not.toContain(TOKEN);
  expect(await page.content()).not.toContain(TOKEN);

  await page.getByText("Maya Okafor").click();
  await expect(page.getByText("Walk me through a checkout outage you handled.")).toBeVisible();
  await expect(
    page.getByText("Requirement: Designs for failure in distributed systems").first(),
  ).toBeVisible();
  await expect(page.getByText(/score|rating|ranking/i)).toHaveCount(0);
  await shot("briefing");

  await page.getByRole("button", { name: "Settings" }).click();
  await expect(page.getByText("0.1.0")).toBeVisible();
  await shot("settings");

  // "Open in Kiviro" from the web app's launch page: the link Windows hands to the running app
  // (second-instance argv) opens that interview's briefing.
  await app.evaluate(({ app: electronApp }, link) => {
    electronApp.emit("second-instance", {}, ["kiviro.exe", link], "");
  }, `kiviro://interview/${INTERVIEW}?workspace=${WS}`);
  await expect(page.getByText("Walk me through a checkout outage you handled.")).toBeVisible();
  // A link to a workspace the user isn't in is refused with a message.
  await app.evaluate(({ app: electronApp }, link) => {
    electronApp.emit("second-instance", {}, ["kiviro.exe", link], "");
  }, `kiviro://interview/${INTERVIEW}?workspace=33333333-3333-4333-8333-333333333333`);
  await expect(page.getByRole("alert")).toContainText("workspace you aren't a member of");
  await page.getByRole("button", { name: "Sign out" }).last().click();
  await expect(page.getByRole("heading", { name: "Sign in to Kiviro" })).toBeVisible();

  // New windows and navigation away from the app's own page are refused (checked last: a
  // cancelled navigation leaves Playwright waiting on the page).
  expect(await page.evaluate(() => window.open("https://example.com/") === null)).toBe(true);
  await page.evaluate(() => {
    location.href = "https://example.com/";
  });
  await new Promise((r) => setTimeout(r, 1000));
  const url = await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows()[0]!.webContents.getURL(),
  );
  expect(url).toMatch(/^app:\/\/renderer\//);

  expect(api.seen.userAgent.length).toBeGreaterThan(0);
  expect(api.seen.userAgent.every((ua) => ua === "KiviroDesktop/0.1.0")).toBe(true);
  expect(errors).toEqual([]);
  await app.close();
});
