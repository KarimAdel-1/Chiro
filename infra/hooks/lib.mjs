// Shared helpers for Kiro agent hooks (.kiro/hooks/*.json → `node infra/hooks/<script>.mjs`).
// Kiro passes a JSON payload on stdin. Its documented fields are hook_event_name, cwd,
// session_id, tool_name and tool_input; the file path for file events isn't documented,
// so these helpers search the payload instead of assuming one field name.
import { spawnSync } from "node:child_process";
import { existsSync, readFileSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "../..");

/** Read the hook payload from stdin. Returns {} when there is none (manual runs). */
export function readPayload() {
  if (process.stdin.isTTY) return {};
  try {
    const raw = readFileSync(0, "utf8").trim();
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

/** Depth-first search for the first string value under one of `keys`. */
function findString(value, keys, depth = 0) {
  if (depth > 6 || value === null || typeof value !== "object") return undefined;
  for (const key of keys) {
    if (typeof value[key] === "string" && value[key]) return value[key];
  }
  for (const child of Object.values(value)) {
    const found = findString(child, keys, depth + 1);
    if (found) return found;
  }
  return undefined;
}

/** The file a file-event hook fired for, as a repo-relative path with "/" separators. */
export function changedFile(payload) {
  const raw =
    process.argv[2] || findString(payload, ["file_path", "filePath", "path", "file", "uri"]) || "";
  if (!raw) return "";
  const cleaned = raw.replace(/^file:\/\/\/?/, "");
  const abs = isAbsolute(cleaned) ? cleaned : resolve(payload.cwd ?? ROOT, cleaned);
  return relative(ROOT, abs).split(sep).join("/");
}

/** The shell command a PreToolUse hook is about to run (empty if none). */
export function shellCommand(payload) {
  const input = payload.tool_input ?? payload.toolInput ?? payload;
  if (typeof input === "string") return input;
  return findString(input, ["command", "cmd", "script"]) ?? "";
}

/** The workspace package that owns a repo-relative file, e.g. "@ii/database". */
export function owningPackage(file) {
  const m = /^(apps|packages)\/([^/]+)\//.exec(file);
  if (!m) return undefined;
  const pkgJson = join(ROOT, m[1], m[2], "package.json");
  if (!existsSync(pkgJson)) return undefined;
  return JSON.parse(readFileSync(pkgJson, "utf8")).name;
}

/** Run a command from the repo root with inherited output; returns the exit code. */
export function run(cmd, args) {
  // On Windows `pnpm` is a .cmd shim, which needs a shell. Arguments here are fixed strings
  // from these scripts (never payload content), so joining them for the shell is safe.
  const res =
    process.platform === "win32"
      ? spawnSync([cmd, ...args].join(" "), { cwd: ROOT, stdio: "inherit", shell: true })
      : spawnSync(cmd, args, { cwd: ROOT, stdio: "inherit" });
  return res.status ?? 1;
}

/** Run a command and capture stdout (for git queries). */
export function capture(cmd, args) {
  const res = spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 32 * 1024 * 1024 });
  return res.status === 0 ? res.stdout : "";
}
