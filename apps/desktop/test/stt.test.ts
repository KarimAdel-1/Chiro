import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { WebSocketServer } from "ws";
import { ChannelStt, FixtureSource, ProviderSource, type Piece } from "../src/main/capture/stt";

/**
 * Spec 06 task 23.4 against a loopback stand-in for the provider: the client secret goes in the
 * Authorization header, audio is appended before the open is queued, and each completed text is
 * paired with the span main committed. An error (an empty commit) drops its span.
 */

let server: WebSocketServer | null = null;
afterEach(() => {
  server?.close();
  server = null;
});

async function provider(onMessage: (m: { type: string }, reply: (o: object) => void) => void) {
  const auth: string[] = [];
  server = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  server.on("connection", (ws, req) => {
    auth.push(String(req.headers.authorization));
    ws.on("message", (raw) =>
      onMessage(JSON.parse(String(raw)), (o) => ws.send(JSON.stringify(o))),
    );
  });
  await new Promise((r) => server!.once("listening", r));
  return { url: `ws://127.0.0.1:${(server.address() as AddressInfo).port}`, auth };
}

describe("ProviderSource", () => {
  it("pairs each completed text with its committed span", async () => {
    let n = 0;
    const appends: number[] = [];
    const p = await provider((m, reply) => {
      if (m.type === "input_audio_buffer.append") appends.push(1);
      if (m.type !== "input_audio_buffer.commit") return;
      n++;
      if (n === 2)
        return reply({ type: "error", error: { code: "input_audio_buffer_commit_empty" } });
      reply({ type: "conversation.item.input_audio_transcription.delta", delta: `piece ${n}` });
      reply({
        type: "conversation.item.input_audio_transcription.completed",
        transcript: `piece ${n}`,
      });
    });
    const finals: Piece[] = [];
    const src = new ProviderSource(
      "ek_test_secret",
      { onPartial: () => {}, onFinal: (f) => finals.push(f), onError: () => {} },
      p.url,
    );
    src.appendPcm(new Int16Array(2400));
    src.commit({ startMs: 0, endMs: 900 });
    src.commit({ startMs: 1000, endMs: 1100 });
    src.commit({ startMs: 2000, endMs: 2900 });
    await expect.poll(() => finals.length).toBe(2);
    expect(p.auth).toEqual(["Bearer ek_test_secret"]);
    expect(appends).toHaveLength(1);
    expect(finals).toEqual([
      { startMs: 0, endMs: 900, text: "piece 1" },
      { startMs: 2000, endMs: 2900, text: "piece 3" },
    ]);
    src.close();
  });
});

describe("ChannelStt start", () => {
  it("waits for the provider's socket to open before capture may start (no queued burst)", async () => {
    let opened = 0;
    const p = await provider(() => {});
    server!.on("connection", () => opened++);
    const stt = new ChannelStt({
      mint: async () => ({
        token: "ek_live",
        expiresAt: new Date(Date.now() + 600_000),
        mode: "live",
      }),
      fixtureLines: [],
      providerUrl: p.url,
      events: { onPartial: () => {}, onFinal: () => {}, onError: () => {}, onState: () => {} },
    });
    await stt.start();
    // By the time start() returns, the provider has the connection: the first audio goes straight out.
    expect(opened).toBe(1);
    stt.stop();
  });

  it("doesn't hold capture up when the provider can't be reached", async () => {
    const stt = new ChannelStt({
      mint: async () => ({
        token: "ek_live",
        expiresAt: new Date(Date.now() + 600_000),
        mode: "live",
      }),
      fixtureLines: [],
      providerUrl: "ws://127.0.0.1:9/closed",
      events: { onPartial: () => {}, onFinal: () => {}, onError: () => {}, onState: () => {} },
    });
    const t0 = Date.now();
    await stt.start();
    expect(Date.now() - t0).toBeLessThan(4_500);
    stt.stop();
  });
});

describe("FixtureSource and ChannelStt", () => {
  it("uses the fixture for a fake token and opens no provider connection", async () => {
    const finals: Piece[] = [];
    const states: string[] = [];
    let minted = 0;
    const stt = new ChannelStt({
      mint: async () => {
        minted++;
        return { token: "fake", expiresAt: new Date(Date.now() + 600_000), mode: "fake" };
      },
      fixtureLines: ["first line", "second line"],
      providerUrl: "ws://127.0.0.1:9/never",
      events: {
        onPartial: () => {},
        onFinal: (f) => finals.push(f),
        onError: () => {},
        onState: (s) => states.push(s),
      },
    });
    await stt.start();
    stt.commit({ startMs: 0, endMs: 500 });
    stt.commit({ startMs: 600, endMs: 900 });
    await expect.poll(() => finals.length).toBe(2);
    expect(finals.map((f) => f.text)).toEqual(["first line", "second line"]);
    expect(states).toEqual(["connected"]);
    expect(minted).toBe(1);
    stt.stop();
  });

  it("says when minting fails, so the window can show it while recording continues", async () => {
    const states: string[] = [];
    const stt = new ChannelStt({
      mint: async () => {
        throw new Error("STT_UNAVAILABLE");
      },
      fixtureLines: [],
      events: {
        onPartial: () => {},
        onFinal: () => {},
        onError: () => {},
        onState: (s) => states.push(s),
      },
    });
    await stt.start();
    expect(states).toEqual(["unavailable"]);
    stt.stop();
    const f = new FixtureSource([], { onPartial: () => {}, onFinal: () => {}, onError: () => {} });
    f.close();
  });
});
