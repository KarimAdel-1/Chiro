import type {} from "@ii/database/testing/global-setup";
import type {} from "@ii/storage/testing/global-setup";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { createLogger } from "../src/logger";
import { SYSTEM_PING } from "../src/jobs/ping";
import { startWorker, type RunningWorker } from "../src/worker";

const db = inject("db");
// The skeleton tests don't touch storage; a placeholder config is enough when none is running.
const storage = inject("storage") ?? {
  endpoint: "http://127.0.0.1:9",
  region: "us-east-1",
  bucket: "unused",
  accessKeyId: "unused",
  secretAccessKey: "unused",
};

describe("worker skeleton", () => {
  let worker: RunningWorker;
  let base: string;

  beforeAll(async () => {
    worker = await startWorker({
      databaseUrl: db.appUrl,
      storage,
      healthPort: 0,
      logger: createLogger({ level: "silent" }),
    });
    base = `http://127.0.0.1:${worker.health.port}`;
  });
  afterAll(async () => {
    await worker.stop();
  });

  it("processes a system.ping job", async () => {
    const id = await worker.boss.send(SYSTEM_PING, {});
    expect(id).toBeTruthy();

    let job = await worker.boss.getJobById(SYSTEM_PING, id!);
    for (let i = 0; i < 40 && job?.state !== "completed"; i++) {
      await new Promise((r) => setTimeout(r, 250));
      job = await worker.boss.getJobById(SYSTEM_PING, id!);
    }
    expect(job?.state).toBe("completed");
    expect(job?.output).toEqual({ ok: true });
  });

  it("serves /health and /ready without secrets", async () => {
    const health = await fetch(`${base}/health`);
    expect(health.status).toBe(200);
    expect(await health.json()).toEqual({ status: "ok" });

    const ready = await fetch(`${base}/ready`);
    expect(ready.status).toBe(200);
    const text = await ready.text();
    expect(JSON.parse(text)).toEqual({
      status: "ready",
      checks: { database: true, queue: true },
    });
    for (const secret of [db.appUrl, "app_user", "postgres://", "127.0.0.1"]) {
      expect(text).not.toContain(secret);
    }
  });

  it("returns 404 for unknown paths and 405 for non-GET", async () => {
    expect((await fetch(`${base}/nope`)).status).toBe(404);
    expect((await fetch(`${base}/health`, { method: "POST" })).status).toBe(405);
  });
});
