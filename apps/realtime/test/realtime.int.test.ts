import type {} from "@ii/database/testing/global-setup";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import WebSocket from "ws";
import { createLogger } from "../src/logger";
import { startRealtime, type RunningRealtime } from "../src/server";
import type { SessionVerifier } from "../src/session-verifier";

const db = inject("db");
const USER_ID = "33333333-3333-4333-8333-333333333333";

// Stands in for the web app: the cookie "session=valid" is a signed-in user.
const verifier: SessionVerifier = {
  verify: async ({ cookie }) => (cookie === "session=valid" ? { userId: USER_ID } : null),
};

function connect(port: number, headers: Record<string, string> = {}): WebSocket {
  return new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers });
}

const closeCode = (ws: WebSocket) =>
  new Promise<number>((resolve, reject) => {
    ws.once("close", (code) => resolve(code));
    ws.once("error", reject);
  });

const nextMessage = (ws: WebSocket) =>
  new Promise<unknown>((resolve) => ws.once("message", (d) => resolve(JSON.parse(d.toString()))));

const open = (ws: WebSocket) => new Promise<void>((resolve) => ws.once("open", () => resolve()));

describe("realtime skeleton", () => {
  let server: RunningRealtime;

  beforeAll(async () => {
    server = await startRealtime({
      port: 0,
      appUrl: "http://localhost:3000",
      databaseUrl: db.appUrl,
      verifier,
      logger: createLogger({ level: "silent" }),
    });
  });
  afterAll(async () => {
    await server.stop();
  });

  it("closes an unauthenticated socket with 4401", async () => {
    const ws = connect(server.port);
    expect(await closeCode(ws)).toBe(4401);
  });

  it("closes a socket with an invalid session with 4401", async () => {
    const ws = connect(server.port, { cookie: "session=forged" });
    expect(await closeCode(ws)).toBe(4401);
  });

  it("answers ping with pong for an authenticated socket", async () => {
    const ws = connect(server.port, { cookie: "session=valid" });
    await open(ws);
    const reply = nextMessage(ws);
    ws.send(JSON.stringify({ type: "ping", id: "abc" }));
    expect(await reply).toEqual({ type: "pong", id: "abc" });
    ws.close();
  });

  it("handles a message sent immediately on open even when verification is slow", async () => {
    // Regression: the handshake used to complete before verification, so a ping sent on
    // `open` arrived before the handler was attached and was silently dropped.
    const slow = await startRealtime({
      port: 0,
      appUrl: "http://localhost:3000",
      databaseUrl: db.appUrl,
      verifier: {
        verify: async (h) => {
          await new Promise((r) => setTimeout(r, 300));
          return verifier.verify(h);
        },
      },
      logger: createLogger({ level: "silent" }),
    });
    try {
      const ws = connect(slow.port, { cookie: "session=valid" });
      const reply = nextMessage(ws);
      ws.once("open", () => ws.send(JSON.stringify({ type: "ping", id: "fast" })));
      expect(await reply).toEqual({ type: "pong", id: "fast" });
      ws.close();
    } finally {
      await slow.stop();
    }
  });

  it("rejects malformed messages without closing the socket", async () => {
    const ws = connect(server.port, { cookie: "session=valid" });
    await open(ws);
    for (const bad of ["not json", JSON.stringify({ type: "unknown" }), JSON.stringify({})]) {
      const reply = nextMessage(ws);
      ws.send(bad);
      expect(await reply).toEqual({ type: "error", code: "INVALID_MESSAGE" });
    }
    const reply = nextMessage(ws);
    ws.send(JSON.stringify({ type: "ping" }));
    expect(await reply).toEqual({ type: "pong" });
    ws.close();
  });

  it("refuses browser connections from another origin", async () => {
    const ws = connect(server.port, { cookie: "session=valid", origin: "https://evil.example" });
    const status = await new Promise<number>((resolve) => {
      ws.once("unexpected-response", (_req, res) => resolve(res.statusCode ?? 0));
      ws.once("error", () => {});
    });
    expect(status).toBe(403);
  });

  it("serves /health and /ready without secrets", async () => {
    const base = `http://127.0.0.1:${server.port}`;
    expect(await (await fetch(`${base}/health`)).json()).toEqual({ status: "ok" });
    const ready = await fetch(`${base}/ready`);
    const text = await ready.text();
    expect(ready.status).toBe(200);
    expect(JSON.parse(text)).toEqual({ status: "ready", checks: { database: true } });
    for (const secret of [db.appUrl, "app_user", "postgres://"]) expect(text).not.toContain(secret);
  });
});
