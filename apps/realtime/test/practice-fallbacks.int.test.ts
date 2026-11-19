import type {} from "@ii/database/testing/global-setup";
import {
  createAiRuntime,
  createFakeLiveProvider,
  FakeSpeechProvider,
  PROMPTS_DIR,
  ProviderError,
  type LlmProvider,
  type ProviderRequest,
} from "@ii/ai";
import {
  createDatabase,
  getSession,
  insertPersona,
  listSegments,
  schema,
  startPracticeSession,
  withWorkspace,
  type InterviewSession,
} from "@ii/database";
import { makeInterviewWorkspace, type InterviewWs } from "@ii/database/testing/interviews";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { startRealtime, type RunningRealtime } from "../src/server";
import { Client, MODELS, verifier } from "./helpers";

/**
 * Spec 06 task 14.5 (Req 31.6, 31.7, 34.1): practice fallbacks in fake mode. Speech always fails
 * here, and the candidate's model fails whenever the interviewer's question contains
 * "[model down]". Speech failing → the answer arrives as text only; the model failing → a scripted
 * answer marked `scripted`; the interviewer's audio is never stored.
 */

const urls = inject("db");
const database = createDatabase(urls.appUrl, { max: 6 });
const db = database.db;

const SCRIPTED = "I worked on payments and queues.";
const base = createFakeLiveProvider();
const candidateCalls: number[] = [];

/** The fake provider, except the simulated candidate fails on "[model down]". */
const candidateDown = (req: ProviderRequest) => {
  if (!req.instructions.startsWith("You play a fictional job candidate")) return false;
  candidateCalls.push(Date.now());
  // Only the latest question: the conversation so far still holds earlier ones.
  const said = req.messages.map((m) => ("content" in m ? m.content : "")).join("\n");
  const last = [...said.matchAll(/^Interviewer: (.*)$/gm)].at(-1)?.[1] ?? "";
  return last.includes("[model down]");
};
const provider: LlmProvider = {
  name: "fake",
  complete: (req, signal) =>
    candidateDown(req)
      ? Promise.reject(new ProviderError("server", 503))
      : base.complete(req, signal),
  stream: (req, signal) =>
    candidateDown(req)
      ? (async function* () {
          yield* [];
          throw new ProviderError("server", 503);
        })()
      : base.stream(req, signal),
  embed: (req, signal) => base.embed(req, signal),
};
const speech = new FakeSpeechProvider({ fail: true });

let server: RunningRealtime;
let A: InterviewWs;
let practice: InterviewSession;

beforeAll(async () => {
  const ai = createAiRuntime({
    db,
    provider,
    models: MODELS,
    promptsDir: PROMPTS_DIR,
    enqueue: async () => {},
    speech: { provider: speech, model: "fake", voice: "marin" },
  });
  server = await startRealtime({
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
      turnGapMs: 300,
      fallbackMs: 2_500,
      sessionBudgetUsd: 1.5,
      serviceTier: "priority",
    },
  });
  A = await makeInterviewWorkspace(db, `rtpf${Date.now()}`);
  practice = await withWorkspace(
    db,
    { workspaceId: A.workspaceId, userId: A.ownerId },
    async (s) => {
      const persona = await insertPersona(s, {
        roleId: A.roleId,
        name: "Sam Rivera",
        seniority: "Senior",
        background: "Fictional backend engineer.",
        strengths: ["Queues"],
        gaps: ["Load testing"],
        profile: {
          headline: { id: "f_pfheadline1", text: "Backend engineer" },
          skills: [{ id: "f_pfskill0001", text: "TypeScript" }],
          experience: [],
        },
        scriptedAnswers: [SCRIPTED],
        origin: "seed",
      });
      return startPracticeSession(s, {
        userId: A.ownerId,
        roleId: A.roleId,
        rubricVersionId: A.versionId,
        personaId: persona.id,
        weakSpots: [{ kind: "vague_answer" }],
        retentionDays: 7,
      });
    },
  );
});

afterAll(async () => {
  await server?.stop();
  await database.close();
});

async function ask(p: Client, text: string, turnSeq: number) {
  p.send({ type: "practice.text_turn", turnId: crypto.randomUUID(), text });
  const said = await p.next((m) => m.type === "practice.candidate_text" && m.turnSeq === turnSeq);
  const end = await p.next((m) => m.type === "practice.audio_end" && m.turnSeq === turnSeq);
  const line = await p.next(
    (m) => m.type === "transcript.updated" && m.channel === "synthetic" && m.text === said.text,
  );
  p.send({ type: "practice.playback_done", turnSeq });
  return { said, end, line };
}

describe("practice fallbacks (Req 31.6, 31.7)", () => {
  it("speech fails: the answer comes as text only; the model fails: a scripted answer, marked", async () => {
    const p = new Client(server.port, A.ownerId);
    await p.open();
    p.send({
      type: "session.join",
      workspaceId: A.workspaceId,
      sessionId: practice.id,
      lastServerSeq: 0,
    });
    await p.next((m) => m.type === "session.joined");

    // 1. The model answers; speech fails, so no audio, a zero-length end, and the text stands.
    const t1 = await ask(p, "Thanks for joining. How is your day going so far?", 1);
    expect(t1.said).toMatchObject({ scripted: false });
    expect(t1.said.text).toMatch(/Pretty good/);
    expect(t1.end.durationMs).toBe(0);
    expect(p.of("practice.audio")).toEqual([]);
    expect(speech.calls.length).toBeGreaterThan(0);

    // 2. The candidate's model fails: the persona's scripted answer, labelled as scripted.
    const calls = candidateCalls.length;
    const t2 = await ask(p, "[model down] Tell me about your last project.", 2);
    expect(candidateCalls.length).toBeGreaterThan(calls);
    expect(t2.said).toMatchObject({ scripted: true, text: SCRIPTED });
    expect(t2.line.speaker).toBe("candidate");

    // The session keeps going: a later question gets a model answer again.
    const t3 = await ask(p, "How is your week going?", 3);
    expect(t3.said).toMatchObject({ scripted: false });
    p.ws.close();

    // Stored: text segments only (interviewer typed, candidate synthetic), and no audio at all.
    const ctx = { workspaceId: A.workspaceId, userId: A.ownerId };
    // Segment rows are written alongside the socket messages; wait for the last one.
    let segments = await withWorkspace(db, ctx, (s) => listSegments(s, practice.id));
    for (let i = 0; i < 50 && segments.length < 6; i++) {
      await new Promise((r) => setTimeout(r, 100));
      segments = await withWorkspace(db, ctx, (s) => listSegments(s, practice.id));
    }
    expect(segments.map((s) => s.channel).sort()).toEqual([
      "mic",
      "mic",
      "mic",
      "synthetic",
      "synthetic",
      "synthetic",
    ]);
    expect(segments.every((s) => typeof s.text === "string")).toBe(true);
    const media = await withWorkspace(db, ctx, (s) => s.tx.select().from(schema.mediaAssets));
    expect(media.filter((m) => m.sessionId === practice.id)).toEqual([]);
    const stored = await withWorkspace(db, ctx, (s) => getSession(s, practice.id));
    expect(stored!.recordingEnabled).toBe(false);
  });
});
