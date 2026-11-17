import {
  getCaptureSettings,
  insertConsent,
  insertInterview,
  startInterviewSession,
  withWorkspace,
  type Database,
  type InterviewSession,
} from "@ii/database";
import type { InterviewWs } from "@ii/database/testing/interviews";
import type { ModelConfig } from "@ii/ai";
import WebSocket from "ws";
import type { SessionVerifier } from "../src/session-verifier";

/** Shared by the realtime integration suites (live socket, latency). */

// Stands in for the web app: the cookie "user=<id>" is that signed-in user.
export const verifier: SessionVerifier = {
  verify: async ({ cookie }) => {
    const m = /^user=([0-9a-f-]{36})$/.exec(cookie ?? "");
    return m ? { userId: m[1]! } : null;
  },
};

export const MODELS: ModelConfig = {
  fast: { model: "gpt-6-luna", fallback: null },
  balanced: { model: "gpt-6-luna", fallback: null },
  advanced: { model: "gpt-6-luna", fallback: null },
  small: { model: "gpt-5-nano", fallback: null },
  embedding: { model: "text-embedding-3-small", fallback: null },
};
export type Msg = Record<string, unknown> & { type: string };

export class Client {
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

export async function startSession(db: Database, ws: InterviewWs): Promise<InterviewSession> {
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
