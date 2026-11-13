import { spawn, type ChildProcess } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import type { TestProject } from "vitest/node";
import { createStorage, type StorageConfig } from "../storage";

declare module "vitest" {
  export interface ProvidedContext {
    storage: StorageConfig | null;
  }
}

const ACCESS_KEY = "test-access-key";
const SECRET_KEY = "test-secret-key-for-integration-only";
const BUCKET = "ii-test";

function portIsFree(port: number): Promise<boolean> {
  return new Promise((resolve) => {
    const srv = createServer();
    srv.once("error", () => resolve(false));
    srv.listen(port, "127.0.0.1", () => srv.close(() => resolve(true)));
  });
}

/**
 * SeaweedFS uses four HTTP ports (master, volume, filer, S3) plus a gRPC port at +10000 for
 * each. Pick a base where all eight are free, so the test server can't collide with a dev
 * instance (`pnpm storage:local` uses 8333, 18080, 18888, 19333 and their +10000 pairs).
 */
async function findFreePortBlock(): Promise<number> {
  for (let attempt = 0; attempt < 50; attempt++) {
    const base = 20_000 + Math.floor(Math.random() * 15_000);
    const ports = [0, 1, 2, 3].flatMap((i) => [base + i, base + i + 10_000]);
    const free = await Promise.all(ports.map(portIsFree));
    if (free.every(Boolean)) return base;
  }
  throw new Error("No free port block for the test SeaweedFS server.");
}

async function waitUntilReady(config: StorageConfig, timeoutMs: number): Promise<boolean> {
  const storage = createStorage(config);
  const deadline = Date.now() + timeoutMs;
  const probe = Buffer.from("ready");
  const ctx = { workspaceId: "00000000-0000-4000-8000-000000000000" };
  try {
    while (Date.now() < deadline) {
      try {
        await storage.ensureBucket();
        // Ready means a write succeeds: SeaweedFS can create the bucket before its volumes are
        // allocated, and then the first upload stalls.
        const up = await storage.signUpload(ctx, {
          key: `workspaces/${ctx.workspaceId}/readiness-probe`,
          contentType: "text/plain",
          contentLength: probe.length,
        });
        const res = await fetch(up.url, {
          method: "PUT",
          headers: { "content-type": "text/plain" },
          body: probe,
          signal: AbortSignal.timeout(10_000),
        });
        if (!res.ok) throw new Error("probe write failed");
        return true;
      } catch {
        await new Promise((r) => setTimeout(r, 500));
      }
    }
    return false;
  } finally {
    storage.destroy();
  }
}

/**
 * Integration tests need a real S3-compatible server.
 *  - CI / Docker: set TEST_STORAGE_ENDPOINT (+ optional TEST_STORAGE_* credentials).
 *  - No Docker: put the SeaweedFS binary at <repo>/.tools/seaweedfs/weed(.exe) or set WEED_BIN;
 *    this file starts a throwaway server on random local ports.
 * Set REQUIRE_STORAGE=1 (CI does) to fail instead of skipping when none is available.
 */
export default async function setup(project: TestProject) {
  const external = process.env.TEST_STORAGE_ENDPOINT;
  const required = process.env.REQUIRE_STORAGE === "1";

  if (external) {
    const config: StorageConfig = {
      endpoint: external,
      region: "us-east-1",
      bucket: process.env.TEST_STORAGE_BUCKET ?? BUCKET,
      accessKeyId: process.env.TEST_STORAGE_ACCESS_KEY_ID ?? ACCESS_KEY,
      secretAccessKey: process.env.TEST_STORAGE_SECRET_ACCESS_KEY ?? SECRET_KEY,
    };
    if (!(await waitUntilReady(config, 60_000))) throw new Error("Storage server not reachable.");
    project.provide("storage", config);
    return;
  }

  const bin =
    process.env.WEED_BIN ??
    [
      resolve(process.cwd(), "../../.tools/seaweedfs/weed.exe"),
      resolve(process.cwd(), "../../.tools/seaweedfs/weed"),
    ].find((p) => existsSync(p));

  if (!bin) {
    if (required) throw new Error("REQUIRE_STORAGE=1 but no storage server is available.");
    console.warn("[storage tests] No S3 server available: integration tests will be skipped.");
    project.provide("storage", null);
    return;
  }

  const dir = await mkdtemp(join(tmpdir(), "ii-weed-"));
  const configPath = join(dir, "s3.json");
  await writeFile(
    configPath,
    JSON.stringify({
      identities: [
        {
          name: "test",
          credentials: [{ accessKey: ACCESS_KEY, secretKey: SECRET_KEY }],
          actions: ["Read", "Write", "List", "Tagging", "Admin"],
        },
      ],
    }),
  );

  await mkdir(join(dir, "data"));

  const base = await findFreePortBlock();
  const s3Port = base + 3;
  const child: ChildProcess = spawn(
    bin,
    [
      "server",
      `-dir=${join(dir, "data")}`,
      "-ip=127.0.0.1",
      `-master.port=${base}`,
      `-volume.port=${base + 1}`,
      `-filer.port=${base + 2}`,
      "-filer",
      "-s3",
      `-s3.port=${s3Port}`,
      `-s3.config=${configPath}`,
      "-master.volumeSizeLimitMB=64",
      "-volume.max=8",
    ],
    { stdio: "ignore" },
  );

  const config: StorageConfig = {
    endpoint: `http://127.0.0.1:${s3Port}`,
    region: "us-east-1",
    bucket: BUCKET,
    accessKeyId: ACCESS_KEY,
    secretAccessKey: SECRET_KEY,
  };

  const exited = new Promise<void>((r) => child.once("exit", () => r()));
  const stop = async () => {
    // Wait for the process to really exit (a fixed delay isn't enough on a loaded machine, and
    // a live child keeps the test runner from exiting). Force-kill if it ignores the signal.
    child.kill();
    const timeout = (ms: number) =>
      new Promise<"timeout">((r) => setTimeout(() => r("timeout"), ms));
    if ((await Promise.race([exited, timeout(5_000)])) === "timeout") {
      child.kill("SIGKILL");
      await Promise.race([exited, timeout(5_000)]);
    }
    child.unref();
    await rm(dir, { recursive: true, force: true }).catch(() => {});
  };

  if (!(await waitUntilReady(config, 90_000))) {
    await stop();
    throw new Error("The local SeaweedFS server did not become ready.");
  }
  project.provide("storage", config);
  return stop;
}
