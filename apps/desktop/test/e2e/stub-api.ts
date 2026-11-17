import { createHash, randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * A loopback stand-in for the Kivra API with just the routes the desktop shell uses (task 22.5).
 * The sign-in page answers with the `kivra://auth` redirect the real page opens; the exchange
 * checks the PKCE verifier against the challenge it saw.
 */

export const TOKEN = "stub_desktop_token_4b7e";
export const WS = randomUUID();
export const INTERVIEW = randomUUID();
const REQ = randomUUID();

export type StubApi = { url: string; seen: { userAgent: string[] }; close(): Promise<void> };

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
  const seen = { userAgent: [] as string[] };
  const server: Server = createServer((req, res) => {
    const url = new URL(req.url ?? "/", "http://stub");
    const json = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json" });
      res.end(JSON.stringify(body));
    };
    let raw = "";
    req.on("data", (c) => (raw += c));
    req.on("end", () => {
      if (url.pathname.startsWith("/api/")) seen.userAgent.push(String(req.headers["user-agent"]));
      if (url.pathname === "/desktop/sign-in") {
        challenge = url.searchParams.get("challenge") ?? "";
        res.writeHead(302, {
          location: `kivra://auth?code=${code}&state=${url.searchParams.get("state")}`,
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
      if (req.headers.authorization !== `Bearer ${TOKEN}`)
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
      if (url.pathname === "/api/v1/desktop/auth/revoke") {
        res.writeHead(204);
        return res.end();
      }
      json(404, { error: { code: "NOT_FOUND", message: "Not found." } });
    });
  });
  await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
  const { port } = server.address() as AddressInfo;
  return {
    url: `http://127.0.0.1:${port}`,
    seen,
    close: () => new Promise((r) => server.close(() => r())),
  };
}
