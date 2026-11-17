// Builds the desktop app into dist/ (spec 06 task 22.1):
//   dist/main.cjs, dist/preload.cjs, dist/renderer/{index.html,renderer.js,styles.css,…}
//   node build.mjs          build
//   node build.mjs --win    the Windows installer (task 26, waiting for the owner's decision)
// After building, the output is scanned (task 22.4): a key-shaped string or the provider key's
// variable name anywhere in the bundle fails the build.
import { copyFile, mkdir, readFile, readdir, rm, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import tailwind from "@tailwindcss/postcss";
import { build } from "esbuild";
import postcss from "postcss";
import { scanBundleText } from "./scan-bundle.mjs";

const here = dirname(fileURLToPath(import.meta.url));
const src = join(here, "src");
const out = join(here, "dist");
const web = join(here, "..", "web");

if (process.argv.includes("--win")) {
  console.error(
    "The Windows installer is spec 06 task 26, which waits for the owner's decision. Nothing built.",
  );
  process.exit(1);
}

const pkg = JSON.parse(await readFile(join(here, "package.json"), "utf8"));
await rm(out, { recursive: true, force: true });
await mkdir(join(out, "renderer", "fonts"), { recursive: true });
await mkdir(join(out, "renderer", "capture"), { recursive: true });

const common = { bundle: true, logLevel: "warning", legalComments: "none", sourcemap: false };
await Promise.all([
  build({
    ...common,
    entryPoints: [join(src, "main", "main.ts")],
    outfile: join(out, "main.cjs"),
    platform: "node",
    format: "cjs",
    target: "node22",
    external: ["electron"],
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
await copyFile(join(web, "src", "assets", "kivra-mark-128.png"), join(out, "renderer", "mark.png"));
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
