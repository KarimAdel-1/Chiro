import type {} from "@ii/database/testing/global-setup";
import {
  createAiRuntime,
  createFakeLiveProvider,
  FakeSpeechProvider,
  PROMPTS_DIR,
  type ProviderRequest,
} from "@ii/ai";
import { createDatabase } from "@ii/database";
import { makeInterviewWorkspace } from "@ii/database/testing/interviews";
import pino from "pino";
import { afterAll, describe, expect, inject, it } from "vitest";
import { startRealtime, type RunningRealtime } from "../src/server";
import { Client, MODELS, startSession, verifier } from "./helpers";

/**
 * Spec 06 task 31.4 (design "Latency budget", D14 revised): replays a live interview with the
 * provider delays the capture spike recorded on 17 Nov 2026 (task 1.4), in fake mode, and
 * measures from the end of the candidate's speech to the first checked suggestion. The p90 must
 * stay within 4,000 ms; a model too slow for the budget must be covered by the fallback at
 * 2,500 ms after the turn.
 *
 * Recorded delays (priority tier, `gpt-6-luna` with no reasoning):
 * - transcription, end of speech → final text: 1,052 ms p50 and 1,283 ms p90 (client VAD 500 ms);
 * - suggestion stream to its first question ≈ 1.1 s, plus ≈ 0.85 s for that question's safety
 *   check (first checked suggestion 1.9–2.1 s);
 * - coverage and claims run alongside the suggestions (≈ 1.5 s).
 */

const urls = inject("db");
const database = createDatabase(urls.appUrl, { max: 6 });
const db = database.db;

/** Transcription delays between the spike's p50 and p90, in ms (end of speech → final). */
const STT_MS = [1_010, 1_052, 1_060, 1_090, 1_120, 1_160, 1_200, 1_240, 1_283, 1_290];

const SUGGEST = "You help a human interviewer during a live job interview";
const recorded = (req: ProviderRequest) => {
  if (req.instructions.startsWith(SUGGEST)) return 1_100;
  const name = req.output?.name;
  if (name === "safety_verdicts") return 850;
  if (name === "coverage" || name === "claims") return 1_500;
  if (name === "summary") return 1_000;
  return 300;
};

async function serve(latency: (req: ProviderRequest) => number): Promise<RunningRealtime> {
  const ai = createAiRuntime({
    db,
    provider: createFakeLiveProvider({ latencyMs: latency }),
    models: MODELS,
    promptsDir: PROMPTS_DIR,
    enqueue: async () => {},
    speech: { provider: new FakeSpeechProvider(), model: "fake", voice: "marin" },
  });
  return startRealtime({
    port: 0,
    appUrl: "http://localhost:3000",
    databaseUrl: urls.appUrl,
    verifier,
    logger: pino({ level: "silent" }),
    database,
    live: {
      ai,
      aiMode: "fake",
      speechReady: true,
      turnGapMs: 900,
      fallbackMs: 2_500,
      sessionBudgetUsd: 5,
      serviceTier: "priority",
    },
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!;
};

/**
 * One candidate turn: the interviewer's question, then the candidate's answer whose final text
 * arrives `stt` ms after the candidate stopped (with the silence that has passed by then, D8).
 * Returns ms from the end of speech to the first suggestion list of this turn.
 */
async function turn(c: Client, seq: number, stt: number, answer: string): Promise<number> {
  const before = c.of("suggestions.update").length;
  c.send({
    type: "segment.final",
    seq,
    channel: "mic",
    speaker: "interviewer",
    startMs: seq * 10_000,
    endMs: seq * 10_000 + 2_000,
    text: "Tell me about a system you made faster with TypeScript.",
    silenceMs: 1_000,
  });
  const speechEnd = Date.now();
  await sleep(stt);
  c.send({
    type: "segment.final",
    seq: seq + 1,
    channel: "system",
    speaker: "system",
    startMs: seq * 10_000 + 3_000,
    endMs: seq * 10_000 + 8_000,
    text: answer,
    silenceMs: stt,
  });
  await c.next(
    (m) => m.type === "suggestions.update" && c.of("suggestions.update").length > before,
    15_000,
  );
  return Date.now() - speechEnd;
}

describe("latency with recorded provider delays (task 31.4)", () => {
  let server: RunningRealtime;
  afterAll(async () => {
    await database.close();
  });

  it("p50 and p90 from the end of speech to the first checked suggestion stay within 4,000 ms", async () => {
    server = await serve(recorded);
    const ms: number[] = [];
    // One fresh workspace and session per measurement: each is a session's first suggestion
    // list (later turns may repeat the fake's questions, which aren't shown twice), and earlier
    // sessions' open live runs don't count against the workspace's concurrent-run limit.
    for (const [i, stt] of STT_MS.entries()) {
      const W = await makeInterviewWorkspace(db, `lat${Date.now()}${i}`);
      const session = await startSession(db, W);
      const c = new Client(server.port, W.interviewerId);
      await c.open();
      c.send({
        type: "session.join",
        workspaceId: W.workspaceId,
        sessionId: session.id,
        lastServerSeq: 0,
      });
      await c.next((m) => m.type === "session.joined");
      ms.push(
        await turn(
          c,
          1,
          stt,
          "We moved the order service to read replicas in TypeScript and added a queue for retries.",
        ),
      );
      // The first list came from the model, not the fallback.
      expect(String(c.of("suggestions.update")[0]!.origin)).not.toMatch(/^fallback/);
      c.ws.close();
    }
    const p50 = pct(ms, 50);
    const p90 = pct(ms, 90);
    console.warn(`latency (ms): p50 ${p50}, p90 ${p90}, all ${ms.join(", ")}`);
    expect(p90).toBeLessThanOrEqual(4_000);
    await server.stop();
  }, 180_000);

  it("a model too slow for the budget is covered by the fallback at 2,500 ms", async () => {
    server = await serve((req) => (req.instructions.startsWith(SUGGEST) ? 6_000 : recorded(req)));
    const W = await makeInterviewWorkspace(db, `latf${Date.now()}`);
    const session = await startSession(db, W);
    const c = new Client(server.port, W.interviewerId);
    await c.open();
    c.send({
      type: "session.join",
      workspaceId: W.workspaceId,
      sessionId: session.id,
      lastServerSeq: 0,
    });
    await c.next((m) => m.type === "session.joined");
    const ms = await turn(
      c,
      1,
      1_052,
      "We moved the order service to read replicas and added a queue.",
    );
    const first = c.of("suggestions.update")[0]!;
    console.warn(`fallback after ${ms} ms (origin ${String(first.origin)})`);
    expect(String(first.origin)).toMatch(/^fallback/);
    // End of speech + transcription (1,052 ms) + the 2,500 ms fallback, with scheduling slack.
    expect(ms).toBeGreaterThanOrEqual(1_052 + 2_400);
    expect(ms).toBeLessThanOrEqual(1_052 + 2_500 + 700);
    c.ws.close();
    await server.stop();
  }, 60_000);
});
