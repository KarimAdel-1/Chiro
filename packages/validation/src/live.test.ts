import { describe, expect, it } from "vitest";
import {
  BriefingView,
  ClientMessage,
  ConsentBody,
  IPC_INVOKE,
  isIpcInvokeChannel,
  LiveSourceRef,
  ServerMessage,
  SessionRecordBody,
  SourceRef,
  StartPracticeBody,
  Suggestion,
  loadEnv,
  realtimeEnv,
  webEnv,
  workerEnv,
  aiMode,
} from "./index";

const U = "6f1c1b7e-2f7a-4c55-9a51-4bb1d8a3c111";
const U2 = "6f1c1b7e-2f7a-4c55-9a51-4bb1d8a3c222";

const suggestion = {
  type: "follow_up",
  question: "How did you load test the replicas?",
  why: "Load testing is a must-have.",
  targets: [U],
  sources: [{ kind: "requirement", requirementId: U }],
  keyPoints: [{ text: "Realistic traffic", sources: [{ kind: "requirement", requirementId: U }] }],
  priority: 1,
};

describe("live sources", () => {
  it("accepts transcript and kb_chunk sources only in the live union, not in plans", () => {
    const transcript = {
      kind: "transcript",
      segmentIds: [U],
      quote: "we added a queue",
      atMs: 1200,
    };
    expect(LiveSourceRef.safeParse(transcript).success).toBe(true);
    expect(SourceRef.safeParse(transcript).success).toBe(false);
    expect(LiveSourceRef.safeParse({ kind: "kb_chunk", chunkId: U, quote: "x" }).success).toBe(
      true,
    );
  });

  it("refuses a UUID where a ProfileFact ID is required, and a fact ID where a UUID is", () => {
    expect(LiveSourceRef.safeParse({ kind: "cv", factId: U, quote: "x" }).success).toBe(false);
    expect(LiveSourceRef.safeParse({ kind: "cv", factId: "f_abcd1234", quote: "x" }).success).toBe(
      true,
    );
    expect(
      LiveSourceRef.safeParse({ kind: "requirement", requirementId: "f_abcd1234" }).success,
    ).toBe(false);
  });
});

describe("suggestions", () => {
  it("parses a cited suggestion", () => {
    expect(Suggestion.safeParse(suggestion).success).toBe(true);
  });

  it("refuses a suggestion without a source", () => {
    expect(Suggestion.safeParse({ ...suggestion, sources: [] }).success).toBe(false);
  });

  it("refuses unknown fields, including any score, rating or verdict", () => {
    for (const extra of ["score", "rating", "verdict", "ranking"])
      expect(Suggestion.safeParse({ ...suggestion, [extra]: 3 }).success).toBe(false);
  });
});

describe("session schemas", () => {
  const record = {
    consentId: U,
    startedAt: "2026-11-17T10:00:00.000Z",
    endedAt: "2026-11-17T10:45:00.000Z",
    durationMs: 2_700_000,
    captureMode: "video_call",
    pauses: [],
    reconnects: 0,
    audioQuality: { warnings: 0, codes: [] },
    screenShareWarningAcknowledged: null,
    questionsAsked: 9,
    finalCoverage: [],
    flags: 1,
    notes: 2,
    appVersion: "0.1.0",
  };

  it("parses a session record and refuses score, transcript or voice fields", () => {
    expect(SessionRecordBody.safeParse(record).success).toBe(true);
    for (const extra of ["score", "rating", "transcript", "tone", "pace"])
      expect(SessionRecordBody.safeParse({ ...record, [extra]: 1 }).success).toBe(false);
  });

  it("never takes the consent mode from the request body", () => {
    expect(
      ConsentBody.safeParse({
        noticeVersionId: U,
        outcome: "confirmed",
        consentMode: "notice_only",
      }).success,
    ).toBe(false);
  });

  it("refuses a score or rating in the briefing", () => {
    const briefing = {
      interview: {
        id: U,
        scheduledAt: "2026-11-17T10:00:00.000Z",
        plannedDurationMin: 60,
        roundLabel: "Technical",
      },
      candidate: { name: "Maya Okafor", summary: null, facts: [] },
      role: { title: "Backend Engineer", mustHaves: [] },
      plan: null,
      followUps: [],
      notice: {
        versionId: U2,
        version: 1,
        consentMode: "explicit_agreement",
        recordingEnabled: true,
        noticeText: "This interview is recorded.",
        readAloudScript: "Before we start…",
      },
    };
    expect(BriefingView.safeParse(briefing).success).toBe(true);
    expect(BriefingView.safeParse({ ...briefing, score: 70 }).success).toBe(false);
    expect(
      BriefingView.safeParse({ ...briefing, candidate: { ...briefing.candidate, rating: 3 } })
        .success,
    ).toBe(false);
  });

  it("has no practice field that accepts a candidate, document or file", () => {
    const body = { roleId: U, personaId: U2, weakSpots: [{ kind: "cv_contradiction" }] };
    expect(StartPracticeBody.safeParse(body).success).toBe(true);
    for (const extra of ["candidateId", "documentId", "file", "cv"])
      expect(StartPracticeBody.safeParse({ ...body, [extra]: U }).success).toBe(false);
  });
});

describe("realtime protocol", () => {
  it("parses segment.final with silenceMs and refuses the synthetic channel from a client", () => {
    const seg = {
      type: "segment.final",
      seq: 1,
      channel: "system",
      speaker: "system",
      startMs: 0,
      endMs: 900,
      text: "We added a queue.",
      silenceMs: 950,
    };
    expect(ClientMessage.safeParse(seg).success).toBe(true);
    expect(ClientMessage.safeParse({ ...seg, channel: "synthetic" }).success).toBe(false);
    expect(ClientMessage.safeParse({ ...seg, silenceMs: undefined }).success).toBe(false);
    expect(ClientMessage.safeParse({ ...seg, text: "x".repeat(4001) }).success).toBe(false);
  });

  it("refuses unknown message types and unknown fields", () => {
    expect(ClientMessage.safeParse({ type: "suggestion.create" }).success).toBe(false);
    expect(ClientMessage.safeParse({ type: "ping", admin: true }).success).toBe(false);
  });

  it("has no server message with a score field", () => {
    expect(
      ServerMessage.safeParse({ type: "copilot.status", state: "live", message: "ok", score: 1 })
        .success,
    ).toBe(false);
  });
});

describe("desktop IPC", () => {
  it("knows only the design.md channels", () => {
    expect(isIpcInvokeChannel("auth:signIn")).toBe(true);
    expect(isIpcInvokeChannel("fs:readFile")).toBe(false);
    expect(isIpcInvokeChannel("__proto__")).toBe(false);
  });

  it("forwards only live actions through copilot:send", () => {
    const send = IPC_INVOKE["copilot:send"];
    expect(
      send.safeParse({
        message: { type: "note.add", noteId: U, kind: "flag", atMs: 1000 },
      }).success,
    ).toBe(true);
    expect(
      send.safeParse({
        message: { type: "session.join", workspaceId: U, sessionId: U2, lastServerSeq: 0 },
      }).success,
    ).toBe(false);
  });
});

describe("AI modes (D25)", () => {
  const web = {
    APP_URL: "http://localhost:3000",
    DATABASE_URL: "postgres://u:p@localhost:5433/db",
    BETTER_AUTH_SECRET: "x".repeat(32),
    BETTER_AUTH_URL: "http://localhost:3000",
    OBJECT_STORAGE_ENDPOINT: "http://localhost:8333",
    OBJECT_STORAGE_REGION: "us-east-1",
    OBJECT_STORAGE_BUCKET: "b",
    OBJECT_STORAGE_ACCESS_KEY_ID: "k",
    OBJECT_STORAGE_SECRET_ACCESS_KEY: "s",
  };

  it("refuses AI_FAKE=1 in production for web, worker and realtime", () => {
    const prod = {
      ...web,
      NODE_ENV: "production",
      AI_FAKE: "1",
      EMAIL_PROVIDER: "resend",
      RESEND_API_KEY: "r",
      EMAIL_FROM: "a@b.c",
    };
    expect(() => loadEnv(webEnv, prod)).toThrow(/AI_FAKE/);
    expect(() => loadEnv(workerEnv, prod)).toThrow(/AI_FAKE/);
    expect(() => loadEnv(realtimeEnv, prod)).toThrow(/AI_FAKE/);
  });

  it("allows fake mode in development, and AI without an STT model (live sessions refuse later)", () => {
    expect(loadEnv(webEnv, { ...web, AI_FAKE: "1" }).AI_FAKE).toBe("1");
    expect(
      loadEnv(webEnv, { ...web, OPENAI_API_KEY: "sk-test" }).STT_MODEL_REALTIME,
    ).toBeUndefined();
  });

  it("picks fake over live, and off without a key", () => {
    expect(aiMode({ AI_FAKE: "1", OPENAI_API_KEY: "k" })).toBe("fake");
    expect(aiMode({ OPENAI_API_KEY: "k" })).toBe("live");
    expect(aiMode({ OPENAI_API_KEY: "k", AI_DISABLED: "1" })).toBe("off");
    expect(aiMode({})).toBe("off");
  });

  it("defaults the live timing to the measured values (D8, D14, D27)", () => {
    const env = loadEnv(realtimeEnv, web);
    expect(env.TURN_GAP_MS).toBe(900);
    expect(env.COPILOT_FALLBACK_MS).toBe(2_500);
    expect(env.LLM_LIVE_SERVICE_TIER).toBe("priority");
  });
});
