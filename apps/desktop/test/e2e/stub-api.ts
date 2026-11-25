import { createHash, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import { WebSocketServer } from "ws";
import type { AddressInfo } from "node:net";

/**
 * A loopback stand-in for the Kiviro API with just the routes the desktop shell uses (task 22.5).
 * The sign-in page answers with the `kiviro://auth` redirect the real page opens; the exchange
 * checks the PKCE verifier against the challenge it saw.
 */

export const TOKEN = "stub_desktop_token_4b7e";
export const WS = randomUUID();
export const INTERVIEW = randomUUID();
const REQ = randomUUID();

export const SESSION = randomUUID();
export const SUGGESTION = randomUUID();

export type StubApi = {
  url: string;
  realtimeUrl: string;
  seen: {
    userAgent: string[];
    posts: string[];
    segments: { seq: number; text: string; speaker: string }[];
    /** Copilot messages from the live view (suggestion actions, flags, term requests). */
    actions: Record<string, unknown>[];
    stored: Map<string, Buffer>;
    records: unknown[];
    events: string[];
  };
  close(): Promise<void>;
};

function briefing() {
  return {
    interview: {
      id: INTERVIEW,
      scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
      plannedDurationMin: 60,
      roundLabel: "Technical",
    },
    candidate: {
      name: "Maya Okafor",
      summary: "Backend engineer with eight years on payment systems.",
      facts: [{ factId: "f_a1b2c3d4", text: "Led the checkout service team (5 people)" }],
    },
    role: {
      title: "Senior Backend Engineer",
      mustHaves: [{ id: REQ, text: "Designs for failure in distributed systems" }],
    },
    plan: {
      items: [
        {
          id: randomUUID(),
          question: "Walk me through a checkout outage you handled.",
          why: "Tests incident response against the must-have.",
          ai: true,
          sources: [{ kind: "requirement", requirementId: REQ }],
          keyPoints: [
            {
              text: "Names the failure mode and the fix",
              sources: [{ kind: "requirement", requirementId: REQ }],
            },
          ],
        },
      ],
    },
    followUps: [],
    notice: {
      versionId: randomUUID(),
      version: 2,
      consentMode: "explicit_agreement",
      recordingEnabled: true,
      noticeText: "This interview is recorded and transcribed.",
      readAloudScript: "Before we start, a quick note on recording.",
    },
  };
}

export async function startStubApi(): Promise<StubApi> {
  let challenge = "";
  const code = "k".repeat(40);
  const seen: StubApi["seen"] = {
    userAgent: [],
    posts: [],
    segments: [],
    actions: [],
    stored: new Map(),
    records: [],
    events: [],
  };
  const expected = new Map<string, string>();
  const manifests = new Map<string, string>();
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://stub");
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    let raw = "";
    const bytes: Buffer[] = [];
    req.on("data", (c: Buffer) => {
      raw += c;
      bytes.push(c);
    });
    req.on("end", () => {
      if (url.pathname.startsWith("/api/")) seen.userAgent.push(String(req.headers["user-agent"]));
      if (req.method === "POST") seen.posts.push(url.pathname);
      if (url.pathname === "/desktop/sign-in") {
        challenge = url.searchParams.get("challenge") ?? "";
        res.writeHead(302, {
          location: `kiviro://auth?code=${code}&state=${url.searchParams.get("state")}`,
        });
        return res.end();
      }
      if (url.pathname === "/api/v1/desktop/auth/exchange") {
        const body = JSON.parse(raw || "{}") as { code?: string; verifier?: string };
        const ok =
          body.code === code &&
          createHash("sha256").update(String(body.verifier)).digest("base64url") === challenge;
        return ok
          ? json(200, {
              token: TOKEN,
              expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
              user: { id: "u1", name: "Ada Lovelace", email: "ada@example.com" },
            })
          : json(400, { error: { code: "INVALID_CODE", message: "Sign in again." } });
      }
      if (req.headers.authorization !== `Bearer ${TOKEN}` && !url.pathname.startsWith("/storage/"))
        return json(401, { error: { code: "UNAUTHENTICATED", message: "Sign in." } });
      if (url.pathname === "/api/v1/me")
        return json(200, {
          user: { id: "u1", name: "Ada Lovelace", email: "ada@example.com", emailVerified: true },
          workspaces: [
            { workspaceId: WS, name: "Northwind", slug: "northwind", role: "interviewer" },
          ],
        });
      if (url.pathname === `/api/v1/workspaces/${WS}/desktop/interviews`)
        return json(200, {
          items: [
            {
              id: INTERVIEW,
              scheduledAt: new Date(Date.now() + 3_600_000).toISOString(),
              plannedDurationMin: 60,
              candidateName: "Maya Okafor",
              roleTitle: "Senior Backend Engineer",
              roundLabel: "Technical",
              status: "scheduled",
              inProgressElsewhere: false,
            },
          ],
        });
      if (url.pathname === `/api/v1/workspaces/${WS}/interviews/${INTERVIEW}/briefing`)
        return json(200, { briefing: briefing() });
      const base = `/api/v1/workspaces/${WS}`;
      if (url.pathname === `${base}/interviews/${INTERVIEW}/consents`)
        return json(201, { consent: { id: randomUUID(), outcome: "confirmed" } });
      if (url.pathname === `${base}/interviews/${INTERVIEW}/sessions`)
        return json(201, {
          session: { id: SESSION, recordingEnabled: true, sessionMaxMinutes: 120 },
        });
      if (url.pathname === `${base}/sessions/${SESSION}/stt-token`)
        return json(200, {
          token: "fake-token",
          expiresAt: new Date(Date.now() + 600_000).toISOString(),
          model: "fake",
          mode: "fake",
        });
      // Storage stand-in: PUT a chunk (no token on this request, like a presigned URL).
      if (url.pathname.startsWith("/storage/") && req.method === "PUT") {
        seen.stored.set(url.pathname.slice("/storage/".length), Buffer.concat(bytes));
        res.writeHead(200);
        return res.end();
      }
      if (url.pathname === `${base}/sessions/${SESSION}/record`) {
        seen.records.push(JSON.parse(raw));
        return json(200, { stored: true });
      }
      if (url.pathname === `${base}/sessions/${SESSION}/events`) {
        for (const e of (JSON.parse(raw) as { events: { type: string }[] }).events)
          seen.events.push(e.type);
        return json(200, { added: 1 });
      }
      const media = url.pathname.match(
        /\/sessions\/[^/]+\/media\/(mic|system)(\/chunks|\/complete)?$/,
      );
      if (media) {
        const ch = media[1]!;
        if (media[2] === "/chunks") {
          const b = JSON.parse(raw) as { chunks: { idx: number; sha256: string }[] };
          return json(200, {
            chunks: b.chunks.map((c) => {
              expected.set(`${ch}/${c.idx}`, c.sha256);
              return {
                idx: c.idx,
                state: "upload",
                url: `http://127.0.0.1:${port}/storage/${ch}/${c.idx}`,
                expiresAt: new Date(Date.now() + 300_000).toISOString(),
              };
            }),
          });
        }
        if (media[2] === "/complete") {
          manifests.set(ch, (JSON.parse(raw) as { manifestSha256: string }).manifestSha256);
          return json(200, { queued: true });
        }
        const keys = [...expected.keys()].filter((k) => k.startsWith(`${ch}/`));
        const missing = keys
          .filter((k) => {
            const obj = seen.stored.get(k);
            return !obj || createHash("sha256").update(obj).digest("hex") !== expected.get(k);
          })
          .map((k) => Number(k.split("/")[1]));
        return json(200, {
          channel: ch,
          uploadStatus: manifests.has(ch) && !missing.length ? "complete" : "uploading",
          verified: keys.length - missing.length,
          missing,
          manifestSha256: manifests.get(ch) ?? null,
        });
      }
      if (url.pathname === `${base}/sessions/${SESSION}/end`)
        return json(200, { session: { id: SESSION, status: "syncing" } });
      if (url.pathname === "/api/v1/desktop/auth/revoke") {
        res.writeHead(204);
        return res.end();
      }
      json(404, { error: { code: "NOT_FOUND", message: "Not found." } });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;

  // A stand-in for apps/realtime: join, then acknowledge every final segment.
  const rt = new WebSocketServer({ port: 0, host: "127.0.0.1" });
  rt.on("connection", (ws, req) => {
    if (req.headers.authorization !== `Bearer ${TOKEN}`) return ws.close(4401);
    ws.on("message", (raw) => {
      const m = JSON.parse(String(raw)) as {
        type: string;
        seq?: number;
        text?: string;
        speaker?: string;
        requestId?: string;
        term?: string;
      };
      if (["suggestion.action", "note.add", "term.explain", "coverage.set"].includes(m.type))
        seen.actions.push(m);
      if (m.type === "term.explain")
        ws.send(
          JSON.stringify({
            type: "term.explanation",
            requestId: m.requestId,
            text: `${m.term}: a short plain explanation.`,
          }),
        );
      if (m.type === "session.join")
        ws.send(
          JSON.stringify({
            type: "session.joined",
            serverSeq: 0,
            copilot: "live",
            coverage: [],
            suggestions: [],
            speakers: [],
          }),
        );
      if (m.type === "segment.final") {
        seen.segments.push({ seq: m.seq!, text: m.text!, speaker: m.speaker! });
        ws.send(JSON.stringify({ type: "segment.ack", seq: m.seq, segmentId: randomUUID() }));
        // One suggestion after the first piece, for the keyboard shortcuts (Req 20.1).
        if (seen.segments.length === 1)
          ws.send(
            JSON.stringify({
              type: "suggestions.update",
              serverSeq: 1,
              turnSeq: 1,
              origin: "model",
              items: [
                {
                  id: SUGGESTION,
                  type: "cover_gap",
                  question: "How have you run PostgreSQL in production?",
                  why: "A must-have that hasn't come up yet.",
                  targets: [REQ],
                  sources: [{ kind: "requirement", requirementId: REQ }],
                  keyPoints: [],
                  priority: 1,
                  status: "shown",
                  origin: "model",
                  shownAt: new Date().toISOString(),
                },
              ],
            }),
          );
      }
    });
  });
  await new Promise((r) => rt.once("listening", r));
  const rtPort = (rt.address() as AddressInfo).port;
  return {
    url: `http://127.0.0.1:${port}`,
    realtimeUrl: `ws://127.0.0.1:${rtPort}/ws`,
    seen,
    close: async () => {
      rt.close();
      await new Promise<void>((r) => server.close(() => r()));
    },
  };
}
