// Spec 06 task 1 spike: Electron capture and content protection on Windows. Throwaway code.
//   pnpm start                      control window with buttons
//   pnpm start -- --auto [--ec=off] runs 1.1 and 1.2, writes out/results-*.json, quits
const { app, BrowserWindow, desktopCapturer, ipcMain, screen, session } = require("electron");
const { spawn } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");

const OUT = path.join(__dirname, "out");
fs.mkdirSync(OUT, { recursive: true });
const args = process.argv.slice(2);
const AUTO = args.includes("--auto");
const EC = !args.includes("--ec=off");
const LABEL = (args.find((a) => a.startsWith("--label=")) ?? "--label=run").slice(8);

let control;

function windowsInfo() {
  return {
    osRelease: os.release(), // e.g. 10.0.26300
    systemVersion: process.getSystemVersion(),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
  };
}

// "Generic call window": a separate process (not Chromium) plays the candidate's voice through
// the default output device, as a meeting app would. Our own renderer never plays it, so
// Chromium's echo canceller has no reference signal for it, exactly as with Zoom or Teams.
function playCallAudio(file) {
  const wav = path.join(__dirname, "fixtures", file);
  return spawn(
    "powershell",
    ["-NoProfile", "-Command", `(New-Object Media.SoundPlayer '${wav}').PlaySync()`],
    { stdio: "ignore", windowsHide: true },
  );
}

// 1.2 Content protection. Paint a magenta window, take a screen capture the way a screen share
// does (Windows Graphics Capture via desktopCapturer), and count magenta pixels where the window is.
async function protectionCheck(protect) {
  const display = screen.getPrimaryDisplay();
  const bounds = { x: 120, y: 120, width: 360, height: 240 };
  const live = new BrowserWindow({
    ...bounds,
    frame: false,
    alwaysOnTop: true,
    backgroundColor: "#ff00ff",
    show: false,
    skipTaskbar: true,
    webPreferences: { sandbox: true, contextIsolation: true },
  });
  live.setContentProtection(protect);
  await live.loadURL("data:text/html,<body style='margin:0;background:%23ff00ff'></body>");
  live.showInactive();
  await new Promise((r) => setTimeout(r, 1200));
  const sf = display.scaleFactor;
  const size = { width: display.size.width * sf, height: display.size.height * sf };
  const [src] = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: size });
  const img = src.thumbnail;
  const actual = img.getSize();
  const bmp = img.toBitmap(); // BGRA
  const kx = actual.width / display.size.width;
  const ky = actual.height / display.size.height;
  let magenta = 0;
  let total = 0;
  for (
    let y = Math.round((bounds.y + 10) * ky);
    y < Math.round((bounds.y + bounds.height - 10) * ky);
    y += 2
  ) {
    for (
      let x = Math.round((bounds.x + 10) * kx);
      x < Math.round((bounds.x + bounds.width - 10) * kx);
      x += 2
    ) {
      const i = (y * actual.width + x) * 4;
      const b = bmp[i],
        g = bmp[i + 1],
        r = bmp[i + 2];
      total++;
      if (r > 220 && g < 40 && b > 220) magenta++;
    }
  }
  let black = 0;
  for (let i = 0; i < bmp.length; i += 4 * 97)
    if (bmp[i] < 8 && bmp[i + 1] < 8 && bmp[i + 2] < 8) black++;
  fs.writeFileSync(path.join(OUT, `protection-${protect ? "on" : "off"}.png`), img.toPNG());
  live.destroy();
  return {
    contentProtection: protect,
    capturedSize: actual,
    scaleFactor: sf,
    magentaFraction: +(magenta / total).toFixed(3),
    blackSampleFraction: +(black / (bmp.length / (4 * 97))).toFixed(3),
  };
}

ipcMain.handle("protection-check", async () => {
  const off = await protectionCheck(false);
  const on = await protectionCheck(true);
  return {
    windows: windowsInfo(),
    off,
    on,
    // The self-check passes when our own capture sees the window unprotected and doesn't see it protected.
    selfCheckPasses: off.magentaFraction > 0.9 && on.magentaFraction < 0.05,
  };
});

let player;
ipcMain.handle("call-audio", (_e, file) => {
  player?.kill();
  player = playCallAudio(file);
  return true;
});
ipcMain.handle("save", (_e, name, data) => {
  fs.writeFileSync(path.join(OUT, name), Buffer.from(data));
  return path.join(OUT, name);
});
ipcMain.handle("config", () => ({ auto: AUTO, ec: EC, label: LABEL, windows: windowsInfo() }));
ipcMain.handle("done", (_e, results) => {
  const file = path.join(OUT, `results-${LABEL}.json`);
  fs.writeFileSync(file, JSON.stringify(results, null, 2));
  console.log(JSON.stringify(results, null, 2));
  console.log("saved", file);
  if (AUTO) setTimeout(() => app.quit(), 300);
  return file;
});

app.whenReady().then(() => {
  // System audio: answer getDisplayMedia with the primary screen plus WASAPI loopback.
  session.defaultSession.setDisplayMediaRequestHandler(async (_req, callback) => {
    const [src] = await desktopCapturer.getSources({ types: ["screen"] });
    callback({ video: src, audio: "loopback" });
  });
  session.defaultSession.setPermissionRequestHandler((_wc, permission, cb) =>
    cb(permission === "media" || permission === "display-capture"),
  );
  control = new BrowserWindow({
    width: 760,
    height: 720,
    title: "Kivra capture spike",
    webPreferences: {
      preload: path.join(__dirname, "preload.cjs"),
      contextIsolation: true,
      sandbox: true,
      nodeIntegration: false,
    },
  });
  control.loadFile(path.join(__dirname, "control.html"));
});
app.on("window-all-closed", () => app.quit());
