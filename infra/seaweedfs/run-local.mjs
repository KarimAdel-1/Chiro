// No-Docker local object storage: `pnpm storage:local`.
// Runs the SeaweedFS binary from .tools/seaweedfs (or WEED_BIN) with the dev S3 identity from
// infra/seaweedfs/s3.json, S3 on :8333 (matches .env.example). Data lives in .tools/seaweed-data.
// SeaweedFS's default master port 9333 is often taken, so internal ports are moved to 19333+.
import { spawn } from "node:child_process";
import { existsSync, mkdirSync } from "node:fs";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("../../", import.meta.url));
const bin =
  process.env.WEED_BIN ??
  [resolve(root, ".tools/seaweedfs/weed.exe"), resolve(root, ".tools/seaweedfs/weed")].find(
    existsSync,
  );

if (!bin) {
  console.error(
    "SeaweedFS binary not found. Download it from https://github.com/seaweedfs/seaweedfs/releases " +
      "into .tools/seaweedfs/ or set WEED_BIN. (Or use `docker compose up -d`.)",
  );
  process.exit(1);
}

const data = resolve(root, ".tools/seaweed-data");
mkdirSync(data, { recursive: true });

const child = spawn(
  bin,
  [
    "server",
    `-dir=${data}`,
    "-ip=127.0.0.1",
    "-master.port=19333",
    "-volume.port=18080",
    "-filer",
    "-filer.port=18888",
    "-s3",
    "-s3.port=8333",
    `-s3.config=${resolve(root, "infra/seaweedfs/s3.json")}`,
    "-master.volumeSizeLimitMB=256",
    "-volume.max=8",
  ],
  { stdio: "inherit" },
);

child.on("exit", (code) => process.exit(code ?? 0));
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill());
