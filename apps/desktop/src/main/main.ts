import { readFile } from "node:fs/promises";
import { extname, join, normalize, sep } from "node:path";
import { IPC_EVENTS, IPC_INVOKE, type IpcEventChannel } from "@ii/validation/desktop-ipc";
import { BrowserWindow, app, ipcMain, protocol, safeStorage, session, shell } from "electron";
import { ApiError } from "./api";
import { DesktopController } from "./controller";
import { IpcRefused, RENDERER_ORIGIN, dispatch, isRendererUrl } from "./ipc";
import { PrefsStore } from "./prefs";
import { TokenStore } from "./token-store";

/**
 * Electron main (spec 06 task 22.1). The renderer is served from `app://renderer` with a strict
 * CSP, runs sandboxed with context isolation and no Node, can't navigate away or open windows,
 * and talks to main only through the checked IPC surface. API calls, tokens and (later) the
 * transcription connections live here.
 */

const dev = !app.isPackaged;
const API_URL = process.env.KIVRA_API_URL ?? (dev ? "http://localhost:3000" : "https://kivra.app");
const REALTIME_URL =
  process.env.KIVRA_REALTIME_URL ?? (dev ? "ws://localhost:4200" : "wss://live.kivra.app");
// Tests point the app at a throwaway profile; packaged builds always use the real one.
if (dev && process.env.KIVRA_USER_DATA) app.setPath("userData", process.env.KIVRA_USER_DATA);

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
app.userAgentFallback = `KivraDesktop/${app.getVersion()}`;

if (!app.requestSingleInstanceLock()) app.quit();

if (process.defaultApp && process.argv[1])
  app.setAsDefaultProtocolClient("kivra", process.execPath, [process.argv[1]]);
else app.setAsDefaultProtocolClient("kivra");

let win: BrowserWindow | null = null;

function send<C extends IpcEventChannel>(channel: C, data: unknown) {
  const ok = IPC_EVENTS[channel].safeParse(data);
  if (ok.success && win && !win.isDestroyed()) win.webContents.send(channel, ok.data);
}

const controller = new DesktopController({
  apiUrl: API_URL,
  version: app.getVersion(),
  tokens: new TokenStore(join(app.getPath("userData"), "session.bin"), {
    isAvailable: () => safeStorage.isEncryptionAvailable(),
    encrypt: (s) => safeStorage.encryptString(s),
    decrypt: (b) => safeStorage.decryptString(b),
  }),
  prefs: new PrefsStore(join(app.getPath("userData"), "prefs.json")),
  openExternal: async (url) => {
    if (dev && process.env.KIVRA_E2E_FOLLOW_SIGN_IN === "1") return followRedirect(url);
    await shell.openExternal(url);
  },
  emitAuth: (state) => send("event:auth", state),
});

/** Dev and tests only: follow the sign-in page's redirect instead of opening a browser. */
async function followRedirect(url: string) {
  // Node's fetch: Electron's `net.fetch` hides the Location header of a manual redirect.
  const res = await fetch(url, { redirect: "manual" });
  const location = res.headers.get("location");
  if (location) await controller.handleProtocolUrl(location);
}

function handleArgv(argv: string[]) {
  const url = argv.find((a) => a.startsWith("kivra://"));
  if (url) void controller.handleProtocolUrl(url).catch(() => undefined);
}

app.on("second-instance", (_e, argv) => {
  handleArgv(argv);
  if (win) {
    if (win.isMinimized()) win.restore();
    win.focus();
  }
});
app.on("open-url", (e, url) => {
  e.preventDefault();
  void controller.handleProtocolUrl(url).catch(() => undefined);
});

function registerIpc() {
  const handlers = controller.handlers();
  for (const channel of Object.keys(IPC_INVOKE)) {
    ipcMain.handle(channel, async (event, payload: unknown) => {
      const frame = event.senderFrame;
      try {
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
    title: "Kivra",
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
  // Microphone only (the audio check and capture, task 23), and only for the app's own page.
  session.defaultSession.setPermissionRequestHandler((wc, permission, cb, details) => {
    cb(permission === "media" && wc === win?.webContents && isRendererUrl(details.requestingUrl));
  });
  session.defaultSession.setPermissionCheckHandler(
    (_wc, permission, origin) => permission === "media" && isRendererUrl(origin),
  );
  serveRenderer();
  registerIpc();
  createWindow();
  handleArgv(process.argv);
});

app.on("window-all-closed", () => app.quit());
