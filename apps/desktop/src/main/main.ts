import { readFile, statfs, writeFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import {
  CaptureChunk,
  CaptureFailure,
  CaptureLevel,
  CapturePcm,
  IPC_EVENTS,
  IPC_INVOKE,
  type CaptureCommand,
  type IpcEventChannel,
} from "@ii/validation/desktop-ipc";
import {
  BrowserWindow,
  app,
  desktopCapturer,
  ipcMain,
  protocol,
  safeStorage,
  screen,
  session,
  shell,
} from "electron";
import { ApiError } from "./api";
import { CaptureController } from "./capture/capture-controller";
import { FIXTURE_LINES } from "./capture/fixture";
import { ChannelStt } from "./capture/stt";
import { SessionStore } from "./recording/local-store";
import { Uploader } from "./recording/uploader";
import { DesktopController } from "./controller";
import { RealtimeClient } from "./live/realtime-client";
import { parseOpenInterview, type OpenInterview } from "./open-link";
import { protectionSelfCheck } from "./window/protection";
import { IpcRefused, RENDERER_ORIGIN, dispatch, isRendererUrl, type IpcHandlers } from "./ipc";
import { PrefsStore } from "./prefs";
import { TokenStore } from "./token-store";

/**
 * Electron main (spec 06 task 22.1). The renderer is served from `app://renderer` with a strict
 * CSP, runs sandboxed with context isolation and no Node, can't navigate away or open windows,
 * and talks to main only through the checked IPC surface. API calls, tokens, the transcription
 * connections and the realtime socket live here; audio comes from a hidden capture window.
 */

const dev = !app.isPackaged;
// The servers come from the build (build.mjs); only a development run may override them, so a
// local environment variable can't send a packaged app's sign-in or token elsewhere.
const API_URL = (dev && process.env.CHIRO_API_URL) || __CHIRO_API_URL__;
const REALTIME_URL = (dev && process.env.CHIRO_REALTIME_URL) || __CHIRO_REALTIME_URL__;
// Tests point the app at a throwaway profile; packaged builds always use the real one.
if (dev && process.env.CHIRO_USER_DATA) app.setPath("userData", process.env.CHIRO_USER_DATA);
// Tests only: Chromium's synthetic microphone (a tone) instead of a real device.
if (dev && process.env.CHIRO_FAKE_MEDIA === "1") {
  app.commandLine.appendSwitch("use-fake-device-for-media-stream");
  app.commandLine.appendSwitch("use-fake-ui-for-media-stream");
  if (process.env.CHIRO_FAKE_AUDIO_FILE)
    app.commandLine.appendSwitch(
      "use-file-for-fake-audio-capture",
      process.env.CHIRO_FAKE_AUDIO_FILE,
    );
}

const RENDERER_DIR = join(__dirname, "renderer");
const CSP = [
  "default-src 'none'",
  "script-src 'self'",
  // Motion animates with inline style attributes.
  "style-src 'self' 'unsafe-inline'",
  "font-src 'self'",
  "img-src 'self' data:",
  `connect-src 'self' ${new URL(API_URL).origin} ${new URL(REALTIME_URL).origin}`,
  "media-src 'self' blob:",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join("; ");
const TYPES: Record<string, string> = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".woff2": "font/woff2",
  ".svg": "image/svg+xml",
  ".png": "image/png",
};

protocol.registerSchemesAsPrivileged([
  { scheme: "app", privileges: { standard: true, secure: true, supportFetchAPI: true } },
]);
app.userAgentFallback = `ChiroDesktop/${app.getVersion()}`;

if (!app.requestSingleInstanceLock()) app.quit();

// In development Electron runs the app folder, which must follow in the registered command. It's
// app.getAppPath(), not argv[1]: launched with a flag first (`electron --inspect=0 .`, as test
// runners do), argv[1] is the flag, and chiro:// links would open a bare Electron instead.
if (process.defaultApp)
  app.setAsDefaultProtocolClient("chiro", process.execPath, [app.getAppPath()]);
else app.setAsDefaultProtocolClient("chiro");

let win: BrowserWindow | null = null;
let captureWin: BrowserWindow | null = null;

function send<C extends IpcEventChannel>(channel: C, data: unknown) {
  const ok = IPC_EVENTS[channel].safeParse(data);
  if (ok.success && win && !win.isDestroyed()) win.webContents.send(channel, ok.data);
}

const tokens = new TokenStore(join(app.getPath("userData"), "session.bin"), {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (s) => safeStorage.encryptString(s),
  decrypt: (b) => safeStorage.decryptString(b),
});
const prefs = new PrefsStore(join(app.getPath("userData"), "prefs.json"));
const keyCipher = {
  isAvailable: () => safeStorage.isEncryptionAvailable(),
  encrypt: (s: string) => safeStorage.encryptString(s),
  decrypt: (b: Buffer) => safeStorage.decryptString(b),
};
// %APPDATA%/Chiro/sessions/<sessionId>/<channel>/ (design "Local store and upload").
const SESSIONS_DIR = join(app.getPath("userData"), "sessions");
const RECEIPTS_DIR = join(app.getPath("userData"), "receipts");

const controller = new DesktopController({
  apiUrl: API_URL,
  version: app.getVersion(),
  tokens,
  prefs,
  openExternal: async (url) => {
    if (dev && process.env.CHIRO_E2E_FOLLOW_SIGN_IN === "1") return followRedirect(url);
    // Dev and tests only: hand the sign-in URL to the test, which signs in with its own browser
    // and delivers the chiro:// callback the way Windows does (second-instance argv).
    if (dev && process.env.CHIRO_E2E_SIGN_IN_URL_FILE)
      return writeFile(process.env.CHIRO_E2E_SIGN_IN_URL_FILE, url);
    await shell.openExternal(url);
  },
  emitAuth: (state) => {
    send("event:auth", state);
    // D24: a revoked token stops live text at once; uploads wait for the same user.
    if (!state.signedIn) capture.loseAccess();
    else void resumeUploads();
  },
});

/** The hidden window that runs the audio graph (design "Capture path"); created on demand. */
function captureWindow(): BrowserWindow {
  if (captureWin && !captureWin.isDestroyed()) return captureWin;
  captureWin = new BrowserWindow({
    show: false,
    webPreferences: {
      preload: join(__dirname, "capture-preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      // Audio keeps flowing while the window is hidden.
      backgroundThrottling: false,
      devTools: dev,
    },
  });
  captureWin.webContents.setWindowOpenHandler(() => ({ action: "deny" }));
  captureWin.webContents.on("will-navigate", (e) => e.preventDefault());
  void captureWin.loadURL(`${RENDERER_ORIGIN}/capture/index.html`);
  return captureWin;
}

/** Tests only (dev + fake media): the "other side of the call" from a WAV file. */
let fakeSystemAudio: Promise<Uint8Array<ArrayBuffer>> | null = null;
function withFakeSystemAudio(cmd: CaptureCommand): Promise<CaptureCommand> | CaptureCommand {
  const file = process.env.CHIRO_FAKE_SYSTEM_AUDIO_FILE;
  if (!dev || process.env.CHIRO_FAKE_MEDIA !== "1" || !file) return cmd;
  if (cmd.type !== "start" || cmd.mode !== "video_call") return cmd;
  fakeSystemAudio ??= readFile(file).then(
    (b) => new Uint8Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer),
  );
  return fakeSystemAudio.then((bytes) => ({ ...cmd, fakeSystemAudio: bytes }));
}

function sendCapture(command: CaptureCommand) {
  void Promise.resolve(withFakeSystemAudio(command)).then(sendCaptureNow);
}

function sendCaptureNow(cmd: CaptureCommand) {
  const w = captureWindow();
  if (w.webContents.isLoading())
    w.webContents.once("did-finish-load", () => w.webContents.send("capture-cmd", cmd));
  else w.webContents.send("capture-cmd", cmd);
}

const capture = new CaptureController({
  api: controller.api,
  workspaceId: () => controller.workspaceId(),
  window: { send: sendCapture },
  emit: (channel, data) => send(channel, data),
  realtime: ({ workspaceId, sessionId, onMessage, onState }) =>
    new RealtimeClient({
      url: REALTIME_URL,
      workspaceId,
      sessionId,
      getToken: () => tokens.get(),
      userAgent: `ChiroDesktop/${app.getVersion()}`,
      events: { onMessage, onState },
    }),
  stt: ({ mint, onPartial, onFinal, onState }) =>
    new ChannelStt({
      mint,
      fixtureLines: FIXTURE_LINES,
      events: { onPartial, onFinal, onState, onError: () => undefined },
    }),
  micDeviceId: async () => (await prefs.get()).micDeviceId,
  freeBytes: async () => {
    const st = await statfs(app.getPath("userData"));
    return st.bavail * st.bsize;
  },
  version: app.getVersion(),
  device: { os: process.platform, arch: process.arch },
  recording: {
    create: async ({ sessionId, workspaceId, channels }) => {
      const state = await controller.state();
      return SessionStore.create(
        SESSIONS_DIR,
        {
          sessionId,
          workspaceId,
          userEmail: state.signedIn ? state.user.email : "",
          channels,
          createdAt: new Date().toISOString(),
          endedAt: null,
        },
        keyCipher,
      );
    },
    upload: (store) => void uploadStore(store as SessionStore),
  },
});

const uploader = new Uploader({
  api: controller.api,
  put: async (url, body) => {
    // Straight to storage with the signed type and length; no token goes with it.
    // A dropped connection is status 0: the uploader waits and tries again instead of failing.
    const res = await fetch(url, {
      method: "PUT",
      headers: { "content-type": "audio/webm", "content-length": String(body.byteLength) },
      body: new Uint8Array(body),
    }).catch(() => null);
    return res ? { ok: res.ok, status: res.status } : { ok: false, status: 0 };
  },
  receiptsDir: RECEIPTS_DIR,
  onProgress: (p) => send("event:upload", p),
});
const uploading = new Set<string>();

/** Uploads one stored session if it belongs to the signed-in user (D24); retries later if not. */
async function uploadStore(store: SessionStore): Promise<void> {
  if (uploading.has(store.meta.sessionId)) return;
  const state = await controller.state().catch(() => null);
  if (!state?.signedIn || state.user.email !== store.meta.userEmail) return;
  uploading.add(store.meta.sessionId);
  try {
    const r = await uploader.run(store);
    if (r === "waiting") setTimeout(() => void uploadStore(store), 60_000);
  } finally {
    uploading.delete(store.meta.sessionId);
  }
}

/**
 * On start and after sign-in: resume the upload of every ended session left on this computer
 * (crash recovery, task 24.2; never resumes capture), and delete local copies older than 7 days.
 */
async function resumeUploads(): Promise<void> {
  for (const store of await SessionStore.list(SESSIONS_DIR, keyCipher)) {
    if ((await store.ageMs()) > 7 * 24 * 3_600_000) {
      await store.removeWithReceipt(RECEIPTS_DIR);
      continue;
    }
    if (capture.isLive) continue;
    void uploadStore(store);
  }
}

/** Dev and tests only: follow the sign-in page's redirect instead of opening a browser. */
async function followRedirect(url: string) {
  // Node's fetch: Electron's `net.fetch` hides the Location header of a manual redirect.
  const res = await fetch(url, { redirect: "manual" });
  const location = res.headers.get("location");
  if (location) await controller.handleProtocolUrl(location);
}

/** An "Open in Chiro" link from the web app, until the signed-in renderer takes it. */
let pendingOpen: OpenInterview | null = null;

function handleLink(url: string) {
  const open = parseOpenInterview(url);
  if (open) {
    pendingOpen = open;
    send("event:open", {});
    bringToFront();
    return;
  }
  void controller.handleProtocolUrl(url).catch(() => undefined);
}

function handleArgv(argv: string[]) {
  const url = argv.find((a) => a.startsWith("chiro://"));
  if (url) handleLink(url);
}

/**
 * Shows the window in front of the browser that sent a chiro:// link. Windows won't let a background
 * process take the foreground with focus() alone (the window stays behind the browser, or only
 * flashes in the taskbar), so it's raised as topmost for a moment, then put back as it was (the
 * live view's "keep on top" setting is kept).
 */
function bringToFront() {
  if (!win) return;
  if (win.isMinimized()) win.restore();
  win.show();
  const onTop = win.isAlwaysOnTop();
  win.setAlwaysOnTop(true);
  win.moveTop();
  win.focus();
  win.setAlwaysOnTop(onTop);
}

app.on("second-instance", (_e, argv) => {
  handleArgv(argv);
  bringToFront();
});
app.on("open-url", (e, url) => {
  e.preventDefault();
  handleLink(url);
});

function registerIpc() {
  const handlers = {
    ...controller.handlers(),
    // No workspace switch during a session: capture keeps its workspace, but the screen would
    // leave the live view with no way back.
    "workspace:select": async (args) => {
      if (capture.isLive)
        throw new ApiError(409, "SESSION_IN_PROGRESS", "End the interview before switching.");
      return controller.handlers()["workspace:select"]!(args);
    },
    "open:take": async () => {
      const open = pendingOpen;
      pendingOpen = null;
      return open;
    },
    "consent:submit": ({ interviewId, consent }) => capture.consent(interviewId, consent),
    "capture:check": async ({ mode, micDeviceId }) => capture.check(mode, micDeviceId),
    "capture:stopCheck": async () => capture.stopCheck(),
    "capture:start": async (p) => {
      return capture.start(p);
    },
    "capture:end": async () => {
      const r = await capture.end();
      setCompact(false);
      return r;
    },
    "capture:protectionCheck": async () => {
      if (dev && process.env.CHIRO_E2E_PROTECTION === "fail") return { protected: false };
      const w = win;
      if (!w) return { protected: false };
      // The check compares the window's screen area, so the window must be on top: another
      // window covering it would look the same with and without protection.
      const wasOnTop = w.isAlwaysOnTop();
      w.setAlwaysOnTop(true, "screen-saver");
      w.moveTop();
      const result = await protectionSelfCheck({
        setProtection: (on) => w.setContentProtection(on),
        wait: (ms) => new Promise((r) => setTimeout(r, ms)),
        captureRegion: async () => {
          // The window's area of the screen it's on, scaled down (Windows Graphics Capture).
          const bounds = w.getBounds();
          const display = screen.getDisplayMatching(bounds);
          const scale = display.scaleFactor;
          const sources = await desktopCapturer.getSources({
            types: ["screen"],
            thumbnailSize: {
              width: Math.round(display.size.width * scale),
              height: Math.round(display.size.height * scale),
            },
          });
          const src = sources.find((x) => x.display_id === String(display.id)) ?? sources[0];
          if (!src || src.thumbnail.isEmpty()) return null;
          const area = src.thumbnail.crop({
            x: Math.max(0, Math.round((bounds.x - display.bounds.x) * scale)),
            y: Math.max(0, Math.round((bounds.y - display.bounds.y) * scale)),
            width: Math.round(bounds.width * scale),
            height: Math.round(bounds.height * scale),
          });
          return area.isEmpty() ? null : area.resize({ width: 160, height: 100 }).toBitmap();
        },
      }).finally(() => w.setAlwaysOnTop(wasOnTop));
      return result;
    },
    "window:setCompact": async ({ compact }) => {
      setCompact(compact);
      return { compact };
    },
    "window:setOnTop": async ({ onTop }) => {
      win?.setAlwaysOnTop(onTop, "floating");
      return { onTop };
    },
    "window:openDashboard": async ({ interviewId }) => {
      const state = await controller.state();
      const ws = state.signedIn
        ? state.workspaces.find((w) => w.workspaceId === state.workspaceId)
        : undefined;
      if (!ws) return { opened: false };
      await shell.openExternal(
        new URL(`/app/${ws.slug}/interviews/${interviewId}`, API_URL).toString(),
      );
      return { opened: true };
    },
    "capture:pause": async () => capture.pause(),
    "capture:restart": async () => capture.restart(),
    "capture:speaker": async ({ speaker }) => capture.setSpeaker(speaker),
    "capture:resume": async () => capture.resume(),
    "copilot:send": async ({ message }) => {
      capture.send(message);
      return { sent: true };
    },
  } satisfies IpcHandlers;
  for (const channel of Object.keys(IPC_INVOKE)) {
    ipcMain.handle(channel, async (event, payload: unknown) => {
      const frame = event.senderFrame;
      try {
        // Only the app's own window may call; the capture window has no invoke bridge anyway.
        if (event.sender !== win?.webContents) throw new IpcRefused("UNTRUSTED_SENDER");
        const data = await dispatch(handlers, channel, payload, {
          url: frame?.url,
          isMainFrame: !!frame && frame === event.sender.mainFrame,
        });
        return { ok: true, data };
      } catch (e) {
        if (e instanceof IpcRefused)
          return { ok: false, error: { code: e.code, message: "The app refused this request." } };
        if (e instanceof ApiError)
          return { ok: false, error: { code: e.code, message: e.message } };
        console.error("ipc handler failed", channel);
        return {
          ok: false,
          error: { code: "INTERNAL", message: "Something went wrong. Try again." },
        };
      }
    });
  }
}

let normalBounds: Electron.Rectangle | null = null;

/** Compact mode (Req 10.1): a narrow always-on-top window beside the call. */
function setCompact(compact: boolean) {
  if (!win) return;
  if (compact) {
    normalBounds ??= win.getBounds();
    const { x, y, height } = win.getBounds();
    win.setBounds({ x, y, width: 420, height: Math.max(640, Math.min(height, 820)) });
    win.setAlwaysOnTop(true, "floating");
  } else if (normalBounds) {
    win.setBounds(normalBounds);
    normalBounds = null;
    win.setAlwaysOnTop(false);
  }
}

/** Messages from the capture window: only from it, each checked (design "Capture path"). */
function registerCaptureIpc() {
  const fromCapture = (e: Electron.IpcMainEvent) =>
    !!captureWin && e.sender === captureWin.webContents;
  ipcMain.on("capture:level", (e, data: unknown) => {
    const m = CaptureLevel.safeParse(data);
    if (fromCapture(e) && m.success) capture.onLevel(m.data.channel, m.data.db, m.data.ms);
  });
  ipcMain.on("capture:pcm", (e, data: unknown) => {
    const m = CapturePcm.safeParse(data);
    if (fromCapture(e) && m.success) capture.onPcm(m.data.channel, m.data.pcm);
  });
  ipcMain.on("capture:chunk", (e, data: unknown) => {
    const m = CaptureChunk.safeParse(data);
    if (fromCapture(e) && m.success)
      capture.onChunk(m.data.channel, m.data.data, m.data.durationMs);
  });
  ipcMain.on("capture:stopped", (e) => {
    if (fromCapture(e)) capture.onStopped();
  });
  ipcMain.on("capture:failed", (e, data: unknown) => {
    const m = CaptureFailure.safeParse(data);
    if (fromCapture(e) && m.success) capture.onFailed(m.data.code);
  });
}

function serveRenderer() {
  protocol.handle("app", async (req) => {
    const u = new URL(req.url);
    if (u.host !== "renderer") return new Response("Not found", { status: 404 });
    const rel = normalize(decodeURIComponent(u.pathname)).replace(/^[/\\]+/, "") || "index.html";
    const file = join(RENDERER_DIR, rel);
    if (!file.startsWith(RENDERER_DIR + sep)) return new Response("Not found", { status: 404 });
    try {
      const body = await readFile(file);
      return new Response(body, {
        headers: {
          "content-type": TYPES[extname(file)] ?? "application/octet-stream",
          "content-security-policy": CSP,
          "x-content-type-options": "nosniff",
        },
      });
    } catch {
      return new Response("Not found", { status: 404 });
    }
  });
}

function createWindow() {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 420,
    minHeight: 560,
    title: "Chiro",
    backgroundColor: "#f4f4f1",
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      preload: join(__dirname, "preload.cjs"),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      spellcheck: false,
      devTools: dev,
    },
  });
  // Hidden from screen sharing at all times, like a meeting app's own controls (D32): the
  // briefing has CV details too, not only the live view. Windows 10 2004+ leaves the window out
  // of every capture (WDA_EXCLUDEFROMCAPTURE); older versions capture it as black.
  win.setContentProtection(true);
  win.once("ready-to-show", () => win?.show());
  const contents = win.webContents;
  contents.on("will-navigate", (e, url) => {
    if (!isRendererUrl(url)) e.preventDefault();
  });
  contents.on("will-redirect", (e, url) => {
    if (!isRendererUrl(url)) e.preventDefault();
  });
  contents.setWindowOpenHandler(() => ({ action: "deny" }));
  contents.on("will-attach-webview", (e) => e.preventDefault());
  void win.loadURL(`${RENDERER_ORIGIN}/index.html`);
}

void app.whenReady().then(() => {
  // Audio only, and only for the app's own pages: the microphone (the app window lists devices;
  // the capture window records) and the system loopback for the capture window.
  const isOurs = (wc: Electron.WebContents | null) =>
    !!wc && (wc === win?.webContents || wc === captureWin?.webContents);
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
    const allowed =
      (permission === "media" && isOurs(wc)) ||
      (permission === "display-capture" && wc === captureWin?.webContents);
    cb(allowed && isRendererUrl(details.requestingUrl));
  });
  session.defaultSession.setPermissionCheckHandler(
    (wc, permission, origin) => permission === "media" && isOurs(wc) && isRendererUrl(origin),
  );
  // The system loopback (WASAPI) for the capture window only; the screen track it comes with
  // is stopped in the window at once and never read.
  session.defaultSession.setDisplayMediaRequestHandler(async (req, callback) => {
    if (!captureWin || !req.frame || !isRendererUrl(req.frame.url)) return callback({});
    const [screen] = await desktopCapturer.getSources({ types: ["screen"] });
    if (!screen) return callback({});
    callback({ video: screen, audio: "loopback" });
  });
  serveRenderer();
  registerIpc();
  registerCaptureIpc();
  createWindow();
  void resumeUploads().catch(() => undefined);
  handleArgv(process.argv);
});

app.on("window-all-closed", () => app.quit());
