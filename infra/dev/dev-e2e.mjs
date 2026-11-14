// `pnpm dev:e2e`: the web app and the worker for end-to-end runs (the E2E journey uploads a CV,
// and the worker extracts its text). Started directly rather than through turbo, so these
// variables reach both processes:
//  - NEXT_DEV_FS_CACHE=0: no persistent Turbopack dev cache (see apps/web/next.config.ts). On a
//    slow or memory-starved machine its background writes stall requests mid-test.
//  - AI_DISABLED=1: AI is off even if .env has an OpenAI key. Tests never call paid providers.
// Cross-platform (Windows shells can't do `VAR=value cmd`).
import { spawn } from "node:child_process";

const env = { ...process.env, NEXT_DEV_FS_CACHE: "0", AI_DISABLED: "1" };
const children = ["@ii/web", "@ii/worker"].map((pkg) =>
  spawn("pnpm", ["--filter", pkg, "dev"], {
    stdio: "inherit",
    shell: process.platform === "win32",
    env,
  }),
);
for (const child of children) {
  child.on("exit", (code) => {
    for (const other of children) if (other !== child) other.kill();
    process.exit(code ?? 0);
  });
}
for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => children.forEach((c) => c.kill(signal)));
}
