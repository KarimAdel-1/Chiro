import type {} from "@ii/database/testing/global-setup";
import {
  createAiRuntime,
  loadModelConfig,
  OpenAiProvider,
  OpenAiSpeechProvider,
  PROMPTS_DIR,
} from "@ii/ai";
import { loadSttTokenMinter } from "@ii/ai/stt";
import {
  addPlanItems,
  createDatabase,
  insertPersona,
  insertPlan,
  schema,
  startPracticeSession,
  withWorkspace,
} from "@ii/database";
import { makeInterviewWorkspace, planItem } from "@ii/database/testing/interviews";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import WebSocket from "ws";
import { startRealtime, type RunningRealtime } from "../src/server";
import { Client, startSession, verifier } from "./helpers";

/**
 * Spec 06 task 30 (Req 17.1, 36.5): the owner-approved latency run against the real providers.
 * PAID. Runs only through `pnpm --filter @ii/realtime latency:live` with LATENCY_LIVE=1.
 *
 * Desktop: 20 spoken candidate answers (synthesised once, cached) are streamed in real time
 * into the provider's realtime transcription exactly as the desktop does (40 ms frames, energy
 * VAD at -45 dB committing after 500 ms, `silenceMs` from the VAD when a final arrives), and each
 * final goes to the realtime service as `segment.final`; the service runs the real suggestion
 * model, safety classifier, coverage and claims. Measured per turn from the true end of speech:
 * the final transcript and the first suggestion list (model or fallback).
 *
 * Practice: 20 typed interviewer questions to a simulated candidate with real speech. Measured
 * from the question to the candidate's text and to the first audio. (A spoken question adds the
 * transcription time measured in the desktop part.)
 */

const LIVE = process.env.LATENCY_LIVE === "1";
const urls = inject("db");
const database = createDatabase(urls.appUrl, { max: 6 });
const db = database.db;
const env = process.env;
const STT_MODEL = env.STT_MODEL_REALTIME || "gpt-live-transcribe";
const TTS_MODEL = env.TTS_MODEL || "gpt-4o-mini-tts";
const TTS_VOICE = env.TTS_VOICE || "marin";
const TURN_GAP_MS = 900;
const FALLBACK_MS = 2_500;
/** 20 by default (task 30); fewer for a cheap dry run. */
const TURNS = Number(env.LATENCY_TURNS ?? 20);
const turnLogs: Record<string, unknown>[] = [];

/** Fictional interview: the interviewer's question, then the candidate's spoken answer. */
const SCRIPT: [string, string][] = [
  [
    "Can you tell me about a service you scaled recently?",
    "Sure. Last year I moved our order service from a single Postgres instance to read replicas, and we put a queue in front of the payment calls. Peak traffic went up about four times without new incidents.",
  ],
  [
    "What would you do differently if you started again?",
    "Hmm. I'd add load tests much earlier. We only found the connection pool limit in production, and honestly that cost us a weekend.",
  ],
  [
    "How did you decide what to send to the replicas?",
    "We looked at which reads could be a few seconds stale. Reporting and search could, checkout couldn't, so checkout kept reading from the primary.",
  ],
  [
    "Tell me about the queue in front of payments.",
    "We used RabbitMQ. Every payment call became a message with an idempotency key, and the worker retried with backoff, up to five times, before parking it.",
  ],
  [
    "What happened to messages that kept failing?",
    "They went to a dead letter queue. Someone on call looked at them each morning, and most were cards that had expired, so we added a clearer error for those.",
  ],
  [
    "How did you know the change worked?",
    "We tracked p95 latency and error rate before and after. Latency on checkout dropped from about eight hundred to three hundred milliseconds.",
  ],
  [
    "Walk me through a production incident you handled.",
    "One night the payment worker stopped consuming. It turned out a deploy had changed the queue name. I rolled back first, then we added a check to the pipeline.",
  ],
  [
    "What did the team change after that incident?",
    "We wrote a short runbook and added an alert when the queue depth grows for ten minutes. We also started reviewing config changes like code.",
  ],
  [
    "How do you approach load testing?",
    "I start from real traffic shapes, so recorded request mixes, then ramp up until something breaks, and I write down which part broke first.",
  ],
  [
    "What broke first the last time you did that?",
    "The connection pool again, actually. We had too many workers each holding connections, so we put a pooler in front of Postgres.",
  ],
  [
    "How do you make retries safe?",
    "Every request carries an idempotency key, and the handler stores the result for that key, so a retry returns the same answer instead of charging twice.",
  ],
  [
    "Tell me about a disagreement in your team.",
    "We disagreed about splitting the order service. I thought it was too early. We agreed to measure deploy conflicts for a month, and the numbers were low, so we waited.",
  ],
  [
    "How do you review someone else's pull request?",
    "I read the description first, then the tests. If the tests explain the change, the code review is faster. I try to ask questions rather than give orders.",
  ],
  [
    "What's a technical decision you regret?",
    "Using a shared database between two services. It was quick at first, but every schema change needed both teams, and it slowed us down for a year.",
  ],
  [
    "How did you get out of that shared database?",
    "We gave each service its own schema, then moved the tables one by one behind an API. It took about three months.",
  ],
  [
    "How do you keep a migration safe?",
    "Backwards compatible steps. Add the new column, write to both, backfill, switch reads, and only then remove the old one.",
  ],
  [
    "How do you onboard a new engineer?",
    "A small real task in the first week, paired with someone, and a list of the five services they'll touch most, with who owns each.",
  ],
  [
    "What monitoring do you rely on most?",
    "Queue depth and error rate per endpoint. Those two tell me most problems before customers do.",
  ],
  [
    "How do you decide when to add caching?",
    "When the same expensive read is repeated and a little staleness is fine. And I always plan how to invalidate it before adding it.",
  ],
  [
    "Anything you'd like to ask us about the role?",
    "Yes, how is on call organised here, and how much time do engineers get to fix the things that page them?",
  ],
];

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const pct = (xs: number[], p: number) => {
  const s = [...xs].sort((a, b) => a - b);
  return s.length
    ? Math.round(s[Math.min(s.length - 1, Math.ceil((p / 100) * s.length) - 1)]!)
    : null;
};
const stats = (xs: number[]) => ({
  n: xs.length,
  p50: pct(xs, 50),
  p90: pct(xs, 90),
  max: xs.length ? Math.round(Math.max(...xs)) : null,
});

const FRAME_BYTES = 24_000 * 2 * 0.04; // 40 ms of 24 kHz 16-bit mono
const dbOf = (b: Buffer) => {
  let s = 0;
  const n = b.length / 2;
  for (let i = 0; i < n; i++) s += (b.readInt16LE(i * 2) / 32768) ** 2;
  return 20 * Math.log10(Math.sqrt(s / Math.max(1, n)) + 1e-9);
};

/** The candidate's answers as 24 kHz PCM, synthesised once and cached outside the repo. */
async function answerAudio(text: string): Promise<Buffer> {
  const dir = join(tmpdir(), "kiviro-latency-audio");
  await mkdir(dir, { recursive: true });
  const file = join(
    dir,
    `${createHash("sha256").update(`${TTS_MODEL}|${TTS_VOICE}|${text}`).digest("hex").slice(0, 16)}.pcm`,
  );
  const cached = await readFile(file).catch(() => null);
  if (cached) return cached;
  const speech = new OpenAiSpeechProvider({ apiKey: env.OPENAI_API_KEY! });
  const parts: Uint8Array[] = [];
  for await (const p of speech.speak(
    {
      model: TTS_MODEL,
      voice: TTS_VOICE,
      input: text,
      instructions: "A job candidate answering naturally in a live interview, relaxed pace.",
    },
    new AbortController().signal,
  ))
    parts.push(p);
  const pcm = Buffer.concat(parts);
  await writeFile(file, pcm);
  synthSeconds += pcm.length / 48_000;
  return pcm;
}
let synthSeconds = 0;

let server: RunningRealtime;
const report: Record<string, unknown> = {
  at: new Date().toISOString(),
  sttModel: STT_MODEL,
  ttsModel: TTS_MODEL,
};

beforeAll(async () => {
  if (!LIVE) return;
  const ai = createAiRuntime({
    db,
    provider: new OpenAiProvider({ apiKey: env.OPENAI_API_KEY! }),
    models: loadModelConfig(env),
    promptsDir: PROMPTS_DIR,
    enqueue: async () => {
      throw new Error("live runs are never queued");
    },
    speech: {
      provider: new OpenAiSpeechProvider({ apiKey: env.OPENAI_API_KEY! }),
      model: TTS_MODEL,
      voice: TTS_VOICE,
    },
    liveServiceTier: "priority",
  });
  server = await startRealtime({
    port: 0,
    appUrl: "http://localhost:3000",
    databaseUrl: urls.appUrl,
    verifier,
    // Turn logs (IDs, counts and codes only) feed the report's per-turn reasons.
    logger: pino(
      { level: "info" },
      { write: (line: string) => void turnLogs.push(JSON.parse(line)) },
    ),
    database,
    live: {
      ai,
      aiMode: "live",
      speechReady: true,
      turnGapMs: TURN_GAP_MS,
      fallbackMs: FALLBACK_MS,
      sessionBudgetUsd: 3,
      serviceTier: "priority",
    },
  });
});

afterAll(async () => {
  await server?.stop();
  await database.close();
  if (LIVE) {
    await writeFile(join(tmpdir(), "kiviro-latency-report.json"), JSON.stringify(report, null, 2));
    console.warn(
      `report: ${join(tmpdir(), "kiviro-latency-report.json")}\n${JSON.stringify(report, null, 2)}`,
    );
  }
});

async function spend(workspaceId: string, userId: string) {
  const rows = await withWorkspace(db, { workspaceId, userId }, (s) =>
    s.tx.select().from(schema.llmUsage),
  );
  const by: Record<string, number> = {};
  for (const r of rows) by[r.agentId] = (by[r.agentId] ?? 0) + Number(r.costUsd);
  const total = Object.values(by).reduce((a, b) => a + b, 0);
  // Per step: each agent's own call time (successful calls), from the usage rows.
  const ms: Record<string, number[]> = {};
  for (const r of rows) if (r.status === "ok") (ms[r.agentId] ??= []).push(r.latencyMs);
  const steps = Object.fromEntries(Object.entries(ms).map(([k, v]) => [k, stats(v)]));
  return {
    usd: +total.toFixed(4),
    steps,
    byAgent: Object.fromEntries(Object.entries(by).map(([k, v]) => [k, +v.toFixed(4)])),
    calls: rows.length,
    failed: rows
      .filter((r) => r.status !== "ok")
      .map((r) => `${r.agentId}:${r.errorCode ?? r.status}`),
  };
}

describe.skipIf(!LIVE)("latency against the real providers (task 30)", () => {
  it("desktop: 20 spoken answers through real transcription to the first suggestion list", async () => {
    const audio: Buffer[] = [];
    for (const [, a] of SCRIPT.slice(0, TURNS)) audio.push(await answerAudio(a));

    const W = await makeInterviewWorkspace(db, `latlive${Date.now()}`);
    const session = await startSession(db, W);
    // Like a real interview, the session has a plan (spec 05 writes one when it's scheduled):
    // the fallback at COPILOT_FALLBACK_MS shows its open questions when the model is slow.
    await withWorkspace(db, { workspaceId: W.workspaceId, userId: W.ownerId }, async (s) => {
      const plan = await insertPlan(s, {
        interviewId: session.interviewId!,
        applicationId: W.applicationId,
      });
      await addPlanItems(s, plan.id, [
        planItem(W, "Walk me through the most complex system you've owned end to end."),
        planItem(W, "How do you decide when a service should be split?"),
        planItem(W, "Tell me about a production incident you led the response to."),
        planItem(W, "How do you test a change to a payment flow before release?"),
        planItem(W, "How do you review a teammate's pull request?"),
        planItem(W, "Describe a technical disagreement and how it was settled."),
        planItem(W, "How do you keep a slow query from reaching production?"),
        planItem(W, "What would you change first in your current team's deploy process?"),
      ]);
    });
    const c = new Client(server.port, W.interviewerId);
    await c.open();
    c.send({
      type: "session.join",
      workspaceId: W.workspaceId,
      sessionId: session.id,
      lastServerSeq: 0,
    });
    await c.next((m) => m.type === "session.joined");

    // As the desktop gets it from the web's token route: a 10-minute secret for one channel.
    const { token } = await loadSttTokenMinter({
      OPENAI_API_KEY: env.OPENAI_API_KEY,
      STT_MODEL_REALTIME: STT_MODEL,
    })!.mint({ channel: "system" });
    const stt = new WebSocket("wss://api.openai.com/v1/realtime?intent=transcription", {
      headers: { authorization: `Bearer ${token}` },
    });
    await new Promise<void>((res, rej) => (stt.once("open", () => res()), stt.once("error", rej)));

    // The desktop's VAD state (session clock = wall clock since t0).
    const t0 = performance.now();
    const clock = () => performance.now() - t0;
    let speaking = false;
    let quiet = 0;
    let lastVoiced = 0;
    let seq = 0;
    /** Committed pieces in order: where speech ended and which answer it belonged to. */
    const spans: { end: number; turn: number }[] = [];
    let current = -1; // index of the answer being spoken
    const finals: { turn: number; end: number; at: number; silenceMs: number }[] = [];
    /** Every suggestion list after a candidate turn, stamped on arrival. */
    const arrivals: { at: number; origin: string; items: number }[] = [];
    c.ws.on("message", (d) => {
      const m = JSON.parse(String(d)) as {
        type: string;
        turnSeq?: number;
        origin?: string;
        items?: unknown[];
      };
      if (m.type === "suggestions.update" && m.turnSeq !== 0)
        arrivals.push({
          at: clock(),
          origin: String(m.origin ?? "model"),
          items: m.items?.length ?? 0,
        });
    });
    const sttErrors: string[] = [];
    let audioMs = 0;
    stt.on("message", (raw) => {
      const m = JSON.parse(String(raw)) as { type: string; transcript?: string; error?: unknown };
      if (m.type === "conversation.item.input_audio_transcription.completed") {
        const span = spans.shift() ?? { end: lastVoiced, turn: current };
        const endMs = span.end;
        const text = (m.transcript ?? "").trim();
        if (!text) return;
        const silenceMs = speaking ? 0 : Math.round(clock() - lastVoiced);
        finals.push({ turn: span.turn, end: span.end, at: clock(), silenceMs });
        seq++;
        c.send({
          type: "segment.final",
          seq,
          channel: "system",
          speaker: "system",
          startMs: Math.max(0, Math.round(endMs - 4_000)),
          endMs: Math.round(endMs),
          text,
          silenceMs,
        });
      } else if (m.type === "error") {
        spans.shift();
        sttErrors.push(JSON.stringify(m.error).slice(0, 160));
      }
    });
    const pushFrame = (frame: Buffer) => {
      stt.send(
        JSON.stringify({ type: "input_audio_buffer.append", audio: frame.toString("base64") }),
      );
      audioMs += 40;
      const at = clock();
      if (dbOf(frame) > -45) {
        speaking = true;
        quiet = 0;
        lastVoiced = at;
      } else if (speaking && (quiet += 40) >= 500) {
        speaking = false;
        spans.push({ end: lastVoiced, turn: current });
        stt.send(JSON.stringify({ type: "input_audio_buffer.commit" }));
      }
    };
    const silence = Buffer.alloc(FRAME_BYTES);
    /** Stream frames in real time; `until` stops a silence stretch early. */
    async function play(pcm: Buffer | null, ms: number, until?: () => boolean) {
      const start = performance.now();
      const frames = pcm ? Math.ceil(pcm.length / FRAME_BYTES) : Math.ceil(ms / 40);
      for (let k = 0; k < frames; k++) {
        if (until?.()) return;
        const f = pcm ? pcm.subarray(k * FRAME_BYTES, (k + 1) * FRAME_BYTES) : silence;
        pushFrame(
          f.length === FRAME_BYTES ? f : Buffer.concat([f, Buffer.alloc(FRAME_BYTES - f.length)]),
        );
        const wait = start + (k + 1) * 40 - performance.now();
        if (wait > 0) await sleep(wait);
      }
    }

    const turns: {
      sttMs: number | null;
      firstListMs: number | null;
      origin: string | null;
      items: number;
      /** Lists that came during the answer: a pause inside it ended the turn early (D8). */
      midAnswer: number;
    }[] = [];
    for (const [i, [question]] of SCRIPT.slice(0, TURNS).entries()) {
      // The interviewer asks (their own channel, already transcribed), then the candidate answers.
      seq++;
      c.send({
        type: "segment.final",
        seq,
        channel: "mic",
        speaker: "interviewer",
        startMs: Math.round(clock()),
        endMs: Math.round(clock()) + 2_000,
        text: question,
        silenceMs: 1_000,
      });
      const answerStart = clock();
      current = i;
      await play(audio[i]!, 0);
      const speechEnd = lastVoiced; // the true end of this answer
      const after = () => arrivals.find((a) => a.at >= speechEnd);
      // Silence after the answer, as in a real pause, until a list arrives (max 10 s).
      await play(null, 10_000, () => Boolean(after()));
      const list = after() ?? null;
      const lastFinal = finals.find((f) => f.turn === i && f.end === speechEnd);
      turns.push({
        sttMs: lastFinal ? Math.round(lastFinal.at - speechEnd) : null,
        firstListMs: list ? Math.round(list.at - speechEnd) : null,
        origin: list?.origin ?? null,
        items: list?.items ?? 0,
        midAnswer: arrivals.filter((a) => a.at >= answerStart && a.at < speechEnd).length,
      });
      await play(null, 1_500);
    }
    stt.close();
    c.ws.close();

    const ok = turns.filter((t) => t.firstListMs !== null);
    report.desktop = {
      turns: turns.length,
      audioSeconds: Math.round(audioMs / 1000),
      transcription: stats(turns.flatMap((t) => (t.sttMs === null ? [] : [t.sttMs]))),
      endToFirstList: stats(ok.map((t) => t.firstListMs!)),
      fallbackRate: +(
        ok.filter((t) => /^fallback/.test(t.origin ?? "")).length / Math.max(1, ok.length)
      ).toFixed(2),
      noList: turns.length - ok.length,
      emptyLists: ok.filter((t) => t.items === 0).length,
      turnsEndedEarly: turns.filter((t) => t.midAnswer > 0).length,
      perTurn: turns,
      sttErrors,
      copilotTurns: turnLogs
        .filter((l) => l.event === "copilot_turn" || l.event === "live_error")
        .map((l) =>
          l.event === "copilot_turn"
            ? { turnSeq: l.turnSeq, published: l.published, dropped: l.dropped, ms: l.ms }
            : { error: l.where, code: l.code },
        ),
      spend: await spend(W.workspaceId, W.interviewerId),
    };
    expect(ok.length).toBeGreaterThan(0);
  }, 900_000);

  it.skipIf(env.LATENCY_ONLY === "desktop")(
    "practice: 20 questions to the simulated candidate with real speech",
    async () => {
      const W = await makeInterviewWorkspace(db, `latprac${Date.now()}`);
      const practice = await withWorkspace(
        db,
        { workspaceId: W.workspaceId, userId: W.ownerId },
        async (s) => {
          const persona = await insertPersona(s, {
            roleId: W.roleId,
            name: "Sam Rivera",
            seniority: "Senior",
            background:
              "Fictional backend engineer who ran payments and queues at a mid-size shop.",
            strengths: ["Queues", "PostgreSQL"],
            gaps: ["Load testing"],
            profile: {
              headline: { id: "f_lpheadline1", text: "Backend engineer" },
              skills: [{ id: "f_lpskill0001", text: "TypeScript" }],
              experience: [],
            },
            scriptedAnswers: ["I worked on payments and queues."],
            origin: "seed",
          });
          return startPracticeSession(s, {
            userId: W.ownerId,
            roleId: W.roleId,
            rubricVersionId: W.versionId,
            personaId: persona.id,
            weakSpots: [{ kind: "vague_answer" }],
            retentionDays: 1,
          });
        },
      );
      const p = new Client(server.port, W.ownerId);
      await p.open();
      p.send({
        type: "session.join",
        workspaceId: W.workspaceId,
        sessionId: practice.id,
        lastServerSeq: 0,
      });
      await p.next((m) => m.type === "session.joined");

      const rows: { textMs: number; firstAudioMs: number | null; scripted: boolean }[] = [];
      for (const [i, [question]] of SCRIPT.slice(0, TURNS).entries()) {
        const turnSeq = i + 1;
        const t = performance.now();
        p.send({ type: "practice.text_turn", turnId: crypto.randomUUID(), text: question });
        const said = await p.next(
          (m) => m.type === "practice.candidate_text" && m.turnSeq === turnSeq,
          30_000,
        );
        const textMs = performance.now() - t;
        const first = await p
          .next(
            (m) =>
              (m.type === "practice.audio" || m.type === "practice.audio_end") &&
              m.turnSeq === turnSeq,
            30_000,
          )
          .catch(() => null);
        const firstAudioMs = first?.type === "practice.audio" ? performance.now() - t : null;
        await p.next((m) => m.type === "practice.audio_end" && m.turnSeq === turnSeq, 60_000);
        p.send({ type: "practice.playback_done", turnSeq });
        rows.push({
          textMs: Math.round(textMs),
          firstAudioMs: firstAudioMs === null ? null : Math.round(firstAudioMs),
          scripted: Boolean(said.scripted),
        });
        await sleep(400);
      }
      p.ws.close();
      report.practice = {
        turns: rows.length,
        questionToText: stats(rows.map((r) => r.textMs)),
        questionToFirstAudio: stats(
          rows.flatMap((r) => (r.firstAudioMs === null ? [] : [r.firstAudioMs])),
        ),
        scriptedFallbackRate: +(rows.filter((r) => r.scripted).length / rows.length).toFixed(2),
        noAudio: rows.filter((r) => r.firstAudioMs === null).length,
        perTurn: rows,
        spend: await spend(W.workspaceId, W.ownerId),
      };
      report.synthesisedSeconds = Math.round(synthSeconds);
      expect(rows.length).toBe(TURNS);
    },
    900_000,
  );
});
