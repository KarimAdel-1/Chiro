// Builds the desktop app into dist/ (spec 06 task 22.1):
//   dist/main.cjs, dist/preload.cjs, dist/renderer/{index.html,renderer.js,styles.css,…}
//   node build.mjs          build
//   node build.mjs --win    and the Windows installer in release/ (task 26, D23): NSIS, per-user,
//                           no admin rights, unsigned, the kiviro:// scheme registered, a SHA-256
//                           file and third-party notices. Structure after Jitsi Meet Electron's
//                           electron-builder setup (protocols at install time); our own config.
//   node build.mjs --mac    and the macOS disk images in release/ (Intel and Apple Silicon),
//                           unsigned: run on a Mac (electron-builder can't make a .dmg elsewhere).
// After building, the output is scanned (task 22.4): a key-shaped string or the provider key's
// variable name anywhere in the bundle fails the build.
import { createHash } from "node:crypto";
import { copyFile, cp, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/postcss";
import { build } from "esbuild";
import postcss from "postcss";
import { scanBundleText } from "./scan-bundle.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "src");
const out = join(here, "dist");
const web = join(here, "..", "web");

const win = process.argv.includes("--win");
const mac = process.argv.includes("--mac");

const pkg = JSON.parse(await readFile(join(here, "package.json"), "utf8"));
await rm(out, { recursive: true, force: true });
await mkdir(join(out, "renderer", "fonts"), { recursive: true });
await mkdir(join(out, "renderer", "capture"), { recursive: true });

const common = {
  bundle: true,
  logLevel: "warning",
  legalComments: "none",
  sourcemap: false,
  metafile: true,
};
/**
 * The servers a packaged build talks to, fixed at build time (a packaged app never reads them
 * from its environment). Until there's a deployment, the default is the local stack
 * (`pnpm dev`); a deployment build sets DESKTOP_API_URL and DESKTOP_REALTIME_URL.
 */
const apiUrl = process.env.DESKTOP_API_URL || "http://localhost:3000";
const realtimeUrl = process.env.DESKTOP_REALTIME_URL || "ws://localhost:4200/ws";
for (const u of [apiUrl, realtimeUrl]) new URL(u); // fail the build on a malformed URL

const results = await Promise.all([
  build({
    ...common,
    entryPoints: [join(src, "main", "main.ts")],
    outfile: join(out, "main.cjs"),
    platform: "node",
    format: "cjs",
    target: "node22",
    external: ["electron"],
    define: {
      __KIVIRO_API_URL__: JSON.stringify(apiUrl),
      __KIVIRO_REALTIME_URL__: JSON.stringify(realtimeUrl),
    },
  }),
  build({
    ...common,
    entryPoints: [join(src, "preload", "preload.ts")],
    outfile: join(out, "preload.cjs"),
    // A sandboxed preload gets a small CommonJS `require` with `electron` only.
    platform: "node",
    format: "cjs",
    target: "chrome140",
    external: ["electron"],
  }),
  build({
    ...common,
    entryPoints: [join(src, "preload", "capture-preload.ts")],
    outfile: join(out, "capture-preload.cjs"),
    platform: "node",
    format: "cjs",
    target: "chrome140",
    external: ["electron"],
  }),
  // The hidden capture window's audio graph (design "Capture path").
  build({
    ...common,
    entryPoints: [join(src, "capture", "capture.ts")],
    outfile: join(out, "renderer", "capture", "capture.js"),
    platform: "browser",
    format: "iife",
    target: "chrome140",
    minify: true,
  }),
  build({
    ...common,
    entryPoints: [join(src, "renderer", "main.tsx")],
    outfile: join(out, "renderer", "renderer.js"),
    platform: "browser",
    format: "iife",
    target: "chrome140",
    jsx: "automatic",
    minify: true,
    define: { "process.env.NODE_ENV": '"production"' },
  }),
]);

const cssIn = join(src, "renderer", "styles.css");
const css = await postcss([tailwind({ base: here, optimize: { minify: true } })]).process(
  await readFile(cssIn, "utf8"),
  { from: cssIn, to: join(out, "renderer", "styles.css") },
);
await writeFile(join(out, "renderer", "styles.css"), css.css);
await copyFile(join(src, "renderer", "index.html"), join(out, "renderer", "index.html"));
for (const f of ["index.html", "tap-worklet.js"])
  await copyFile(join(src, "capture", f), join(out, "renderer", "capture", f));
await copyFile(
  join(web, "src", "assets", "kiviro-mark-128.png"),
  join(out, "renderer", "mark.png"),
);
await copyFile(
  join(web, "node_modules", "geist", "dist", "fonts", "geist-sans", "Geist-Variable.woff2"),
  join(out, "renderer", "fonts", "Geist-Variable.woff2"),
);

// Secret scan of everything that ships (task 22.4). Report names only, never the value.
const failures = [];
async function scan(dir) {
  for (const e of await readdir(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) await scan(p);
    else if (/\.(cjs|js|css|html)$/.test(e.name)) {
      for (const f of scanBundleText(await readFile(p, "utf8"))) failures.push(`${p}: ${f}`);
    }
  }
}
await scan(out);
if (failures.length) {
  console.error(`Secret scan failed:\n${failures.join("\n")}`);
  await rm(out, { recursive: true, force: true });
  process.exit(1);
}
console.warn(`desktop ${pkg.version} built into dist/`);

if (win) await packageWindows(results);
if (mac) await packageMac(results);

/** Third-party packages bundled into the app, with their licence texts (task 26.1). */
async function notices(metafiles) {
  const dirs = new Set();
  for (const r of metafiles)
    for (const input of Object.keys(r.metafile.inputs)) {
      const m =
        /^(.*node_modules[\\/](?:\.pnpm[\\/][^\\/]+[\\/]node_modules[\\/])?(?:@[^\\/]+[\\/])?[^\\/]+)/.exec(
          input,
        );
      if (m) dirs.add(m[1]);
    }
  const seen = new Map();
  for (const dir of dirs) {
    const abs = resolve(dir); // metafile paths are relative to the working directory
    let meta;
    try {
      meta = JSON.parse(await readFile(join(abs, "package.json"), "utf8"));
    } catch {
      continue;
    }
    const key = `${meta.name}@${meta.version}`;
    if (seen.has(key)) continue;
    let text = "";
    for (const f of await readdir(abs).catch(() => []))
      if (/^(licen[cs]e|copying)(\.|$)/i.test(f)) {
        text = await readFile(join(abs, f), "utf8");
        break;
      }
    seen.set(
      key,
      `${key} (${meta.license ?? "see package"})\n\n${text.trim() || "No licence file in the package."}`,
    );
  }
  const electron = JSON.parse(
    await readFile(join(here, "node_modules", "electron", "package.json"), "utf8"),
  );
  seen.set(
    `electron@${electron.version}`,
    `electron@${electron.version} (MIT), with Chromium and Node.js: their licences ship in the installed app as LICENSES.chromium.html.`,
  );
  return [...seen.keys()]
    .sort()
    .map((k) => seen.get(k))
    .join("\n\n----------------------------------------\n\n");
}

/** The Windows installer (D23): electron-builder on a staged app folder (dist + a lean manifest). */
async function packageWindows(metafiles) {
  const { build: builder, Platform } = await import("electron-builder");
  const stage = join(here, "release", "app");
  await rm(join(here, "release"), { recursive: true, force: true });
  await mkdir(stage, { recursive: true });
  await cp(out, join(stage, "dist"), { recursive: true });
  await writeFile(
    join(stage, "package.json"),
    JSON.stringify(
      {
        name: "kiviro",
        productName: "Kiviro",
        version: pkg.version,
        description: "Kiviro: interview copilot for the desktop.",
        author: "Kiviro",
        license: pkg.license,
        main: "dist/main.cjs",
      },
      null,
      2,
    ),
  );
  await writeFile(join(stage, "THIRD_PARTY_NOTICES.txt"), await notices(metafiles));
  await builder({
    projectDir: stage,
    targets: Platform.WINDOWS.createTarget(["nsis"], 1 /* x64 */),
    publish: "never",
    config: {
      appId: "app.kiviro.desktop",
      productName: "Kiviro",
      artifactName: "Kiviro-Setup-${version}.${ext}",
      directories: { output: join(here, "release") },
      files: ["dist/**/*", "package.json", "THIRD_PARTY_NOTICES.txt"],
      extraResources: [{ from: "THIRD_PARTY_NOTICES.txt", to: "THIRD_PARTY_NOTICES.txt" }],
      electronVersion: JSON.parse(
        await readFile(join(here, "node_modules", "electron", "package.json"), "utf8"),
      ).version,
      npmRebuild: false,
      asar: true,
      // Registered at install time, so the browser's "Open Kiviro?" works before the first launch.
      protocols: [{ name: "Kiviro", schemes: ["kiviro"] }],
      win: {
        icon: join(web, "src", "app", "icon.png"),
        // Unsigned for now (D23): SmartScreen shows "More info → Run anyway".
        signAndEditExecutable: true,
      },
      nsis: {
        oneClick: false,
        perMachine: false,
        allowElevation: false,
        allowToChangeInstallationDirectory: false,
        createDesktopShortcut: true,
        createStartMenuShortcut: true,
        shortcutName: "Kiviro",
        license: undefined,
      },
    },
  });
  for (const f of await readdir(join(here, "release")))
    if (f.endsWith(".exe")) {
      const hash = createHash("sha256")
        .update(await readFile(join(here, "release", f)))
        .digest("hex");
      await writeFile(join(here, "release", `${f}.sha256`), `${hash}  ${f}\n`);
      console.warn(`installer: release/${f}\nsha256: ${hash}`);
    }
}

/**
 * The macOS disk images: the same staged app as Windows, a .dmg per architecture, unsigned
 * (without an Apple Developer ID, Gatekeeper asks: right-click the app, then Open). The
 * microphone and screen-recording prompts explain why they're needed.
 */
async function packageMac(metafiles) {
  const { build: builder, Platform, Arch } = await import("electron-builder");
  const stage = join(here, "release", "app");
  await rm(join(here, "release"), { recursive: true, force: true });
  await mkdir(stage, { recursive: true });
  await cp(out, join(stage, "dist"), { recursive: true });
  await writeFile(
    join(stage, "package.json"),
    JSON.stringify(
      {
        name: "kiviro",
        productName: "Kiviro",
        version: pkg.version,
        description: "Kiviro: interview copilot for the desktop.",
        author: "Kiviro",
        license: pkg.license,
        main: "dist/main.cjs",
      },
      null,
      2,
    ),
  );
  await writeFile(join(stage, "THIRD_PARTY_NOTICES.txt"), await notices(metafiles));
  await builder({
    projectDir: stage,
    targets: Platform.MAC.createTarget(["dmg"], Arch.x64, Arch.arm64),
    publish: "never",
    config: {
      appId: "app.kiviro.desktop",
      productName: "Kiviro",
      artifactName: "Kiviro-${version}-${arch}.${ext}",
      directories: { output: join(here, "release") },
      files: ["dist/**/*", "package.json", "THIRD_PARTY_NOTICES.txt"],
      extraResources: [{ from: "THIRD_PARTY_NOTICES.txt", to: "THIRD_PARTY_NOTICES.txt" }],
      electronVersion: JSON.parse(
        await readFile(join(here, "node_modules", "electron", "package.json"), "utf8"),
      ).version,
      npmRebuild: false,
      asar: true,
      protocols: [{ name: "Kiviro", schemes: ["kiviro"] }],
      mac: {
        icon: join(here, "build-assets", "icon-1024.png"),
        category: "public.app-category.business",
        identity: null, // unsigned until there's an Apple Developer ID
        extendInfo: {
          NSMicrophoneUsageDescription:
            "Kiviro transcribes the interview after the candidate is told and agrees.",
          NSAudioCaptureUsageDescription:
            "Kiviro hears the call's audio (the candidate) to transcribe the interview.",
        },
      },
      dmg: { title: "Kiviro ${version}" },
    },
  });
  for (const f of await readdir(join(here, "release")))
    if (f.endsWith(".dmg")) {
      const hash = createHash("sha256")
        .update(await readFile(join(here, "release", f)))
        .digest("hex");
      await writeFile(
        join(here, "release", `${f}.sha256`),
        `${hash}  ${f}
`,
      );
      console.warn(`disk image: release/${f}
sha256: ${hash}`);
    }
}
