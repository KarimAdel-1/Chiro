import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { _electron as electron, chromium, expect, test } from "@playwright/test";
import { startStubApi, type StubApi } from "./stub-api";

/**
 * Spec 06 task 31.5: the screen-share check on a real Windows 11 desktop. A generic call page in
 * Microsoft Edge shares the entire screen (getDisplayMedia, the path browser meeting apps use);
 * the Kiviro window sits in front of it. The test reads frames of the shared screen and looks at
 * the Kiviro window's area only: with protection on (D32) the call sees the page behind the
 * window, not Kiviro; with protection switched off for a moment, the same capture sees Kiviro
 * (the control, so the method can see windows at all).
 *
 * It uses the real screen, so it runs only on request: `KIVIRO_SCREEN_SHARE_CHECK=1`. Only the
 * window's area is saved (SHOTS_DIR), never the rest of the screen.
 */

const RUN = process.env.KIVIRO_SCREEN_SHARE_CHECK === "1" && process.platform === "win32";
/** The call page's background: what the share must show where Kiviro's window is. */
const CALL_BG = { r: 0x1f, g: 0x6f, b: 0x5c };

let api: StubApi;
test.beforeAll(async () => {
  if (RUN) api = await startStubApi();
});
test.afterAll(async () => {
  await api?.close();
});

test.skip(!RUN, "manual check on a real Windows desktop: set KIVIRO_SCREEN_SHARE_CHECK=1");

test("a screen share doesn't show the Kiviro window (D32)", async () => {
  const edge = await chromium.launch({
    channel: "msedge",
    headless: false,
    args: [
      "--start-maximized",
      "--use-fake-ui-for-media-stream",
      "--auto-select-desktop-capture-source=Entire screen",
      "--auto-select-desktop-capture-source=Screen 1",
    ],
  });
  const call = await (await edge.newContext({ viewport: null })).newPage();
  // A secure context (localhost) is needed for screen capture; the page is served by a route.
  const html = `<!doctype html><title>Generic call</title>
    <body style="margin:0;background:rgb(${CALL_BG.r},${CALL_BG.g},${CALL_BG.b});color:#fff;font:600 28px system-ui">
    <p style="padding:24px">Generic call · sharing the entire screen</p>
    <video id="v" autoplay muted style="position:fixed;right:8px;bottom:8px;width:240px;opacity:.9"></video>
    </body>`;
  await call.route("http://localhost:9/call", (r) =>
    r.fulfill({ body: html, contentType: "text/html" }),
  );
  await call.goto("http://localhost:9/call");
  await call.evaluate(async () => {
    const stream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: false });
    const v = document.getElementById("v") as HTMLVideoElement;
    v.srcObject = stream;
    await v.play();
  });

  const { ELECTRON_RUN_AS_NODE: _drop, ...env } = process.env;
  const app = await electron.launch({
    args: [join(dirname(fileURLToPath(import.meta.url)), "..", "..")],
    env: {
      ...(env as Record<string, string>),
      KIVIRO_API_URL: api.url,
      KIVIRO_USER_DATA: await mkdtemp(join(tmpdir(), "kiviro-share-")),
    },
  });
  const page = await app.firstWindow();
  await expect(page.getByRole("heading", { name: "Sign in to Kiviro" })).toBeVisible();
  // In front of the call page, away from the screen's edges.
  const bounds = await app.evaluate(({ BrowserWindow, screen }) => {
    // The app's window, not the hidden capture window.
    const w = BrowserWindow.getAllWindows().find(
      (x) => !x.webContents.getURL().includes("/capture/"),
    )!;
    w.show();
    w.setBounds({ x: 260, y: 160, width: 900, height: 640 });
    w.setAlwaysOnTop(true);
    w.focus();
    return { ...w.getBounds(), scale: screen.getPrimaryDisplay().scaleFactor };
  });

  /** The shared screen's pixels in the window's area, and how much of it is the call page. */
  const shared = async () => {
    await call.waitForTimeout(1_200);
    return call.evaluate(
      ({ b, bg }) => {
        const v = document.getElementById("v") as HTMLVideoElement;
        const c = document.createElement("canvas");
        c.width = v.videoWidth;
        c.height = v.videoHeight;
        const g = c.getContext("2d")!;
        g.drawImage(v, 0, 0);
        // The frame is in physical pixels; the window's bounds in DIPs.
        const k = v.videoWidth / (screen.width * devicePixelRatio) || 1;
        const x = Math.round(b.x * b.scale * k);
        const y = Math.round(b.y * b.scale * k);
        const w = Math.round(b.width * b.scale * k);
        const h = Math.round(b.height * b.scale * k);
        const px = g.getImageData(x, y, w, h).data;
        let same = 0;
        for (let i = 0; i < px.length; i += 4) {
          const d =
            Math.abs(px[i]! - bg.r) + Math.abs(px[i + 1]! - bg.g) + Math.abs(px[i + 2]! - bg.b);
          if (d < 40) same++;
        }
        const crop = document.createElement("canvas");
        crop.width = w;
        crop.height = h;
        crop.getContext("2d")!.drawImage(c, x, y, w, h, 0, 0, w, h);
        return { share: same / (px.length / 4), png: crop.toDataURL("image/png") };
      },
      { b: bounds, bg: CALL_BG },
    );
  };

  const hidden = await shared();
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().forEach((w) => w.setContentProtection(false)),
  );
  const visible = await shared();
  await app.evaluate(({ BrowserWindow }) =>
    BrowserWindow.getAllWindows().forEach((w) => w.setContentProtection(true)),
  );

  if (process.env.SHOTS_DIR) {
    await mkdir(process.env.SHOTS_DIR, { recursive: true });
    const save = (name: string, url: string) =>
      writeFile(join(process.env.SHOTS_DIR!, name), Buffer.from(url.split(",")[1]!, "base64"));
    await page.screenshot({ path: join(process.env.SHOTS_DIR, "share-window.png") });
    await save("share-seen-protected.png", hidden.png);
    await save("share-seen-unprotected.png", visible.png);
  }
  console.warn(
    `call page pixels in the window's area: protected ${(hidden.share * 100).toFixed(1)} %, unprotected ${(visible.share * 100).toFixed(1)} %`,
  );
  // Protected: the call sees the page behind the window. Unprotected (control): it sees Kiviro.
  expect(hidden.share).toBeGreaterThan(0.95);
  expect(visible.share).toBeLessThan(0.3);

  await app.close();
  await edge.close();
});
