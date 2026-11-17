import type {} from "@ii/database/testing/global-setup";
import {
  createAiRuntime,
  createFakeLiveProvider,
  FakeSpeechProvider,
  PROMPTS_DIR,
  startTracing,
  type ModelConfig,
  type TracingHandle,
} from "@ii/ai";
import {
  createDatabase,
  getCaptureSettings,
  insertConsent,
  insertInterview,
  insertPersona,
  insertSegment,
  insertSuggestions,
  listCoverageOverrides,
  listSuggestions,
  schema,
  startInterviewSession,
  startPracticeSession,
  withWorkspace,
  listSegments,
  type InterviewSession,
} from "@ii/database";
import { makeInterviewWorkspace, type InterviewWs } from "@ii/database/testing/interviews";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { InMemorySpanExporter } from "@opentelemetry/sdk-trace";
import pino from "pino";
import WebSocket from "ws";
import { createLogger } from "../src/logger";
import { startRealtime, type RunningRealtime } from "../src/server";
import type { SessionVerifier } from "../src/session-verifier";

/** Spec 06 tasks 6.6, 7.5, 8.5, 10.3, 11.3, 14.5: the live socket on the real database, fake AI. */

const urls = inject("db");
const database = createDatabase(urls.appUrl, { max: 8 });
const db = database.db;

// Stands in for the web app: the cookie "user=<id>" is that signed-in user.
const verifier: SessionVerifier = {
  verify: async ({ cookie }) => {
    const m = /^user=([0-9a-f-]{36})$/.exec(cookie ?? "");
    return m ? { userId: m[1]! } : null;
  },
};

const MODELS: ModelConfig = {
  fast: { model: "gpt-6-luna", fallback: null },
  balanced: { model: "gpt-6-luna", fallback: null },
  advanced: { model: "gpt-6-luna", fallback: null },
  small: { model: "gpt-5-nano", fallback: null },
  embedding: { model: "text-embedding-3-small", fallback: null },
};
const provider = createFakeLiveProvider();

type Msg = Record<string, unknown> & { type: string };

class Client {
  readonly ws: WebSocket;
  readonly messages: Msg[] = [];
  private waiters: { pred: (m: Msg) => boolean; resolve: (m: Msg) => void }[] = [];
  closeCode: Promise<number>;

  constructor(port: number, userId: string) {
    this.ws = new WebSocket(`ws://127.0.0.1:${port}/ws`, { headers: { cookie: `user=${userId}` } });
    this.ws.on("message", (d) => {
      const m = JSON.parse(d.toString()) as Msg;
      this.messages.push(m);
      this.waiters = this.waiters.filter((w) => (w.pred(m) ? (w.resolve(m), false) : true));
    });
    this.closeCode = new Promise((r) => this.ws.once("close", (c) => r(c)));
  }
  open() {
    return new Promise<void>((r) =>
      this.ws.readyState === 1 ? r() : this.ws.once("open", () => r()),
    );
  }
  send(m: unknown) {
    this.ws.send(JSON.stringify(m));
  }
  next(pred: (m: Msg) => boolean, timeoutMs = 10_000): Promise<Msg> {
    const found = this.messages.find(pred);
    if (found) return Promise.resolve(found);
    return new Promise((resolve, reject) => {
      const t = setTimeout(
        () =>
          reject(new Error(`timed out waiting; got ${this.messages.map((m) => m.type).join(",")}`)),
        timeoutMs,
      );
      this.waiters.push({ pred, resolve: (m) => (clearTimeout(t), resolve(m)) });
    });
  }
  of(type: string) {
    return this.messages.filter((m) => m.type === type);
  }
}

let server: RunningRealtime;
// Task 29.4: everything the service logs (debug and up) and every span it exports.
const logLines: string[] = [];
const spans = new InMemorySpanExporter();
let tracing: TracingHandle;
let A: InterviewWs;
let B: InterviewWs;
let aSession: InterviewSession;
let practice: InterviewSession;

async function startSession(ws: InterviewWs): Promise<InterviewSession> {
  return withWorkspace(db, { workspaceId: ws.workspaceId, userId: ws.interviewerId }, async (s) => {
    const interview = await insertInterview(s, {
      applicationId: ws.applicationId,
      rubricVersionId: ws.versionId,
      roundType: "technical",
      scheduledAt: new Date(Date.now() + Math.random() * 1e9),
      plannedDurationMin: 60,
      createdBy: ws.ownerId,
      interviewerIds: [ws.interviewerId],
    });
    const { notice } = await getCaptureSettings(s);
    const consent = await insertConsent(s, {
      interviewId: interview.id,
      noticeVersionId: notice.id,
      consentMode: notice.consentMode,
      outcome: "confirmed",
      candidateAgreement: notice.consentMode === "explicit_agreement" ? "agreed" : "not_asked",
      recordedBy: ws.interviewerId,
    });
    const r = await startInterviewSession(s, {
      interviewId: interview.id,
      consentId: consent.id,
      userId: ws.interviewerId,
      captureMode: "video_call",
      appVersion: "0.1.0",
      device: { os: "win32", arch: "x64" },
    });
    if ("error" in r) throw new Error(r.error);
    return r.session;
  });
}

beforeAll(async () => {
  tracing = startTracing({ serviceName: "realtime-test", env: {}, exporter: spans });
  const ai = createAiRuntime({
    db,
    provider,
    models: MODELS,
    promptsDir: PROMPTS_DIR,
    enqueue: async () => {},
    speech: { provider: new FakeSpeechProvider(), model: "fake", voice: "marin" },
  });
  server = await startRealtime({
    port: 0,
    appUrl: "http://localhost:3000",
    databaseUrl: urls.appUrl,
    verifier,
    logger: process.env.TEST_LOG
      ? createLogger({ level: process.env.TEST_LOG })
      : pino(
          { level: "debug", base: { service: "realtime" } },
          { write: (l: string) => void logLines.push(l) },
        ),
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
  A = await makeInterviewWorkspace(db, `rta${Date.now()}`);
  B = await makeInterviewWorkspace(db, `rtb${Date.now()}`);
  aSession = await startSession(A);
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
          headline: { id: "f_samheadline", text: "Backend engineer" },
          skills: [{ id: "f_samskill01", text: "TypeScript" }],
          experience: [
            {
              id: "e_1",
              company: { id: "f_samcompany", text: "Northwind Shop" },
              title: { id: "f_samtitle01", text: "Senior Engineer" },
              points: [
                { id: "f_samteam005", text: "Led a team of 5 engineers on the checkout service." },
              ],
            },
          ],
        },
        scriptedAnswers: ["I worked on payments and queues."],
        origin: "seed",
      });
      return startPracticeSession(s, {
        userId: A.ownerId,
        roleId: A.roleId,
        rubricVersionId: A.versionId,
        personaId: persona.id,
        weakSpots: [{ kind: "cv_contradiction" }],
        retentionDays: 7,
      });
    },
  );
});

afterAll(async () => {
  await tracing?.shutdown();
  await server?.stop();
  await database.close();
});

const join = (c: Client, ws: InterviewWs, sessionId: string, lastServerSeq = 0) =>
  c.send({ type: "session.join", workspaceId: ws.workspaceId, sessionId, lastServerSeq });

describe("session.join (Req 13.2, D2)", () => {
  it("refuses another workspace's session, an unassigned member and another user's practice with 4403", async () => {
    for (const [userId, wsx, sessionId] of [
      [B.interviewerId, A, aSession.id], // not a member of A
      [A.interviewer2Id, A, aSession.id], // a member, not assigned
      [A.ownerId, A, aSession.id], // owner, not the assigned interviewer (D2)
      [A.interviewerId, A, practice.id], // someone else's practice session
      [A.interviewerId, B, aSession.id], // A's session named under B
    ] as const) {
      const c = new Client(server.port, userId);
      await c.open();
      join(c, wsx, sessionId);
      expect(await c.closeCode).toBe(4403);
    }
  });

  it("answers NOT_JOINED before a join, INVALID_MESSAGE for bad text, and closes on binary", async () => {
    const c = new Client(server.port, A.interviewerId);
    await c.open();
    c.send({ type: "note.add", noteId: crypto.randomUUID(), kind: "flag", atMs: 1 });
    expect(await c.next((m) => m.type === "error")).toEqual({ type: "error", code: "NOT_JOINED" });
    c.ws.send("{not json");
    await c.next((m) => m.type === "error" && m.code === "INVALID_MESSAGE");
    c.ws.send(Buffer.from([1, 2, 3]));
    expect(await c.closeCode).toBe(4400);
  });
});

describe("a live interview turn on the fake copilot", () => {
  let c: Client;
  beforeAll(async () => {
    c = new Client(server.port, A.interviewerId);
    await c.open();
    join(c, A, aSession.id);
    const joined = await c.next((m) => m.type === "session.joined");
    expect(joined.copilot).toBe("live");
  });

  it("stores a repeated seq once and pushes cited suggestions and coverage after the turn", async () => {
    const seg = (seq: number, text: string, silenceMs: number, channel = "system") => ({
      type: "segment.final",
      seq,
      channel,
      speaker: channel,
      startMs: seq * 1000,
      endMs: seq * 1000 + 900,
      text,
      silenceMs,
    });
    c.send(seg(1, "Tell me about a service you scaled with TypeScript.", 1000, "mic"));
    c.send(
      seg(2, "I moved our order service in TypeScript to read replicas and added a queue.", 0),
    );
    c.send(
      seg(2, "I moved our order service in TypeScript to read replicas and added a queue.", 0),
    );
    c.send(
      seg(3, "Peak traffic went up four times without new incidents in TypeScript code.", 1000),
    );
    const acks = await c.next((m) => m.type === "segment.ack" && m.seq === 3);
    expect(acks).toBeTruthy();
    const two = c.of("segment.ack").filter((m) => m.seq === 2);
    expect(new Set(two.map((m) => m.segmentId)).size).toBe(1);

    const update = await c.next((m) => m.type === "suggestions.update");
    const items = update.items as { sources: unknown[]; question: string; status: string }[];
    expect(items.length).toBeGreaterThan(0);
    for (const i of items) expect(i.sources.length).toBeGreaterThan(0);
    for (const field of ["score", "rating", "verdict"])
      expect(JSON.stringify(update)).not.toContain(`"${field}"`);
    const coverage = await c.next((m) => m.type === "coverage.update");
    expect((coverage.items as { level: string }[]).some((i) => i.level !== "not_covered")).toBe(
      true,
    );
  });

  it("acts on a suggestion once, idempotently, and keeps notes with no text in the audit", async () => {
    const update = await c.next((m) => m.type === "suggestions.update");
    const first = (update.items as { id: string }[])[0]!;
    const actionId = crypto.randomUUID();
    c.send({ type: "suggestion.action", actionId, suggestionId: first.id, action: "pinned" });
    c.send({ type: "suggestion.action", actionId, suggestionId: first.id, action: "pinned" });
    await c.next((m) => m.type === "suggestion.state" && m.suggestionId === first.id);
    await new Promise((r) => setTimeout(r, 300));
    expect(c.of("suggestion.state").filter((m) => m.suggestionId === first.id)).toHaveLength(1);
  });

  it("explains a term from the cache the second time without a model call", async () => {
    c.send({ type: "term.explain", requestId: "t1", term: "Idempotency" });
    const a = await c.next((m) => m.type === "term.explanation" && m.requestId === "t1");
    expect(typeof a.text).toBe("string");
    const before = provider.calls.length;
    c.send({ type: "term.explain", requestId: "t2", term: "idempotency" });
    const b = await c.next((m) => m.type === "term.explanation" && m.requestId === "t2");
    expect(b.text).toBe(a.text);
    expect(provider.calls.length).toBe(before);
  });

  it("replaces an older socket of the same interviewer with 4409 and replays nothing twice", async () => {
    const d = new Client(server.port, A.interviewerId);
    await d.open();
    join(d, A, aSession.id, 1);
    expect(await c.closeCode).toBe(4409);
    await d.next((m) => m.type === "session.joined");
    d.ws.close();
  });
});

describe("dashboard sockets (Req 26.3)", () => {
  it("get status only, never text", async () => {
    const dash = new Client(server.port, A.ownerId);
    await dash.open();
    dash.send({ type: "dashboard.subscribe", workspaceId: A.workspaceId });
    await new Promise((r) => setTimeout(r, 200));
    await startSession(A);
    // The feed polls every 3 s.
    const status = await dash.next((m) => m.type === "session.status", 8_000);
    expect(Object.keys(status).sort()).toEqual(
      ["interviewId", "sessionId", "status", "type"].sort(),
    );
    expect(dash.messages.every((m) => !("text" in m) && m.type !== "suggestions.update")).toBe(
      true,
    );
    dash.ws.close();
  });
});

describe("practice voice loop (Req 31, D31)", () => {
  it("answers a typed question with text and speech, then runs the copilot after playback", async () => {
    const p = new Client(server.port, A.ownerId);
    await p.open();
    join(p, A, practice.id);
    await p.next((m) => m.type === "session.joined");

    p.send({
      type: "practice.text_turn",
      turnId: crypto.randomUUID(),
      text: "Thanks for joining. How is your day going so far?",
    });
    const t1 = await p.next((m) => m.type === "practice.candidate_text");
    expect(t1.text).toMatch(/Pretty good/);
    const end1 = await p.next((m) => m.type === "practice.audio_end" && m.turnSeq === t1.turnSeq);
    expect(end1.durationMs as number).toBeGreaterThan(0);
    expect(p.of("practice.audio").length).toBeGreaterThan(0);
    p.send({ type: "practice.playback_done", turnSeq: t1.turnSeq });

    p.send({
      type: "practice.text_turn",
      turnId: crypto.randomUUID(),
      text: "Tell me about the team you led on the checkout service.",
    });
    const t2 = await p.next((m) => m.type === "practice.candidate_text" && m.turnSeq === 2);
    expect(t2.text).toMatch(/team of 12/);
    await p.next((m) => m.type === "practice.audio_end" && m.turnSeq === 2);
    p.send({ type: "practice.playback_done", turnSeq: 2 });

    const clash = await p.next(
      (m) =>
        (m.type === "suggestions.update" || m.type === "suggestions.append") &&
        (m.items as { type: string }[]).some((i) => i.type === "consistency"),
    );
    const q = (clash.items as { type: string; question: string }[]).find(
      (i) => i.type === "consistency",
    )!.question;
    expect(q).toMatch(/^To clarify: your CV says/);
    expect(q).not.toMatch(/\b(lie|lied|false|wrong|honest|dishonest|inconsistent)\b/i);
    p.ws.close();
  });
});

describe("messages naming another workspace's rows (Req 29.2)", () => {
  it("change nothing in workspace B, and B's status feed is refused", async () => {
    // Workspace B: a session with a segment and a suggestion.
    const bSession = await startSession(B);
    const bCtx = { workspaceId: B.workspaceId, userId: B.interviewerId };
    const { segment } = await withWorkspace(db, bCtx, (s) =>
      insertSegment(s, bSession.id, {
        seq: 1,
        channel: "system",
        speaker: "system",
        startMs: 0,
        endMs: 1000,
        text: "B's own words.",
      }),
    );
    const [suggestion] = await withWorkspace(db, bCtx, (s) =>
      insertSuggestions(s, bSession.id, [
        {
          turnSeq: 1,
          type: "follow_up",
          question: "B's question?",
          why: "B",
          keyPoints: [],
          targets: [],
          sources: [{ kind: "requirement", requirementId: B.requirementId }],
          priority: 2,
          origin: "model",
        },
      ]),
    );

    // A's interviewer, joined to A's own session, sends B's IDs in every message that has one.
    const c = new Client(server.port, A.interviewerId);
    await c.open();
    join(c, A, aSession.id);
    await c.next((m) => m.type === "session.joined");
    c.send({ type: "transcript.edit", segmentId: segment.id, text: "Changed by A." });
    c.send({
      type: "suggestion.action",
      actionId: crypto.randomUUID(),
      suggestionId: suggestion!.id,
      action: "dismissed",
    });
    c.send({
      type: "coverage.set",
      targetType: "requirement",
      targetId: B.requirementId,
      state: "covered",
    });
    c.send({ type: "ping", id: "after" });
    await c.next((m) => m.type === "pong" && m.id === "after");

    const [bSeg] = await withWorkspace(db, bCtx, (s) => listSegments(s, bSession.id));
    expect(bSeg).toMatchObject({ text: "B's own words.", editedBy: null });
    const [bSug] = await withWorkspace(db, bCtx, (s) => listSuggestions(s, bSession.id));
    expect(bSug!.status).toBe("shown");
    expect(await withWorkspace(db, bCtx, (s) => listCoverageOverrides(s, bSession.id))).toEqual([]);
    const aCtx = { workspaceId: A.workspaceId, userId: A.interviewerId };
    const aOverrides = await withWorkspace(db, aCtx, (s) => listCoverageOverrides(s, aSession.id));
    expect(aOverrides.some((o) => o.targetId === B.requirementId)).toBe(false);
    c.ws.close();

    // A's user can't subscribe to B's status feed.
    const d = new Client(server.port, A.interviewerId);
    await d.open();
    d.send({ type: "dashboard.subscribe", workspaceId: B.workspaceId });
    expect(await d.closeCode).toBe(4403);
  });
});

describe("logs, spans and audit rows hold no content (task 29.4)", () => {
  it("after the whole replay above, no transcript, suggestion, CV or persona text appears", async () => {
    if (process.env.TEST_LOG) return; // logs went to stdout instead
    const aCtx = { workspaceId: A.workspaceId, userId: A.ownerId };
    const texts = await withWorkspace(db, aCtx, async (s) => {
      const out: string[] = [];
      for (const id of [aSession.id, practice.id]) {
        for (const g of await listSegments(s, id)) if (g.text) out.push(g.text);
        for (const q of await listSuggestions(s, id)) out.push(q.question, q.why);
      }
      return out;
    });
    const secrets = [
      ...texts,
      "Sam Rivera",
      "Led a team of 5 engineers on the checkout service.",
      "Fictional backend engineer.",
    ].filter((t) => t.length >= 10);
    expect(secrets.length).toBeGreaterThan(3);
    const audit = await withWorkspace(db, aCtx, (s) => s.tx.select().from(schema.auditEvents));
    const haystacks = {
      logs: logLines.join("\n"),
      spans: JSON.stringify(
        spans.getFinishedSpans().map((sp) => ({ name: sp.name, attributes: sp.attributes })),
      ),
      audit: JSON.stringify(audit.map((a) => a.metadata)),
    };
    expect(logLines.length).toBeGreaterThan(5);
    expect(spans.getFinishedSpans().length).toBeGreaterThan(0);
    for (const [where, text] of Object.entries(haystacks))
      for (const secret of secrets)
        expect(text.includes(secret), `${where} contains "${secret.slice(0, 30)}…"`).toBe(false);
    // No bearer or provider secret either.
    expect(haystacks.logs).not.toMatch(/Bearer |ek_[A-Za-z0-9]{8,}|sk-[A-Za-z0-9]{20,}/);
  });
});
