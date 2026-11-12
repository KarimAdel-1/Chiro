// `pnpm dev:e2e`: `pnpm dev` for end-to-end runs, with Turbopack's persistent dev cache turned
// off (NEXT_DEV_FS_CACHE=0, see apps/web/next.config.ts). On a slow or memory-starved machine the
// cache's background writes and compaction stall requests mid-test; without it, E2E timings are
// stable. Cross-platform (Windows shells can't do `VAR=value cmd`).
import { spawn } from "node:child_process";

const child = spawn("pnpm", ["dev"], {
  stdio: "inherit",
  shell: process.platform === "win32",
  env: { ...process.env, NEXT_DEV_FS_CACHE: "0" },
});
child.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
