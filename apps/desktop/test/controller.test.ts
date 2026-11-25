import { createHash, randomUUID } from "node:crypto";
import { mkdtemp } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { AuthStateView } from "@ii/validation/desktop-ipc";
import { beforeEach, describe, expect, it } from "vitest";
import { DesktopController } from "../src/main/controller";
import { PrefsStore } from "../src/main/prefs";
import { TokenStore } from "../src/main/token-store";

/**
 * Spec 06 tasks 22.3 and 22.5 against a stubbed API: the PKCE exchange, the User-Agent, the
 * workspace choice, revoked tokens, and that nothing handed to the renderer contains the token.
 */

const TOKEN = "desk_tok_7f3a9c2e1b4d";
const WS = randomUUID();
const cipher = {
  isAvailable: () => true,
  encrypt: (s: string) => Buffer.from(s).reverse(),
  decrypt: (b: Buffer) => Buffer.from(b).reverse().toString(),
};

type Call = { method: string; path: string; headers: Headers; body: unknown };

function stubApi(opts: { revoked?: boolean } = {}) {
  const calls: Call[] = [];
  let challenge = "";
  const fetch = (async (input: URL | string, init?: RequestInit) => {
    const url = new URL(String(input));
    const headers = new Headers(init?.headers);
    const body = init?.body ? JSON.parse(String(init.body)) : undefined;
    calls.push({ method: init?.method ?? "GET", path: url.pathname + url.search, headers, body });
    const json = (status: number, data: unknown) =>
      new Response(data === null ? null : JSON.stringify(data), {
        status,
        headers: { "content-type": "application/json" },
      });
    if (url.pathname === "/api/v1/desktop/auth/exchange") {
      const ok =
        createHash("sha256").update(body.verifier).digest("base64url") === challenge &&
        body.code === "c".repeat(40);
      return ok
        ? json(200, {
            token: TOKEN,
            expiresAt: new Date(Date.now() + 3_600_000).toISOString(),
            user: { id: "u1", name: "Ada", email: "ada@example.com" },
          })
        : json(400, { error: { code: "INVALID_CODE", message: "Sign in again." } });
    }
    if (headers.get("authorization") !== `Bearer ${TOKEN}` || opts.revoked)
      return json(401, { error: { code: "UNAUTHENTICATED", message: "Sign in." } });
    if (url.pathname === "/api/v1/me")
      return json(200, {
        user: { id: "u1", name: "Ada", email: "ada@example.com", emailVerified: true },
        workspaces: [
          { workspaceId: WS, name: "Northwind", slug: "northwind", role: "interviewer" },
        ],
      });
    if (url.pathname === `/api/v1/workspaces/${WS}/desktop/interviews`)
      return json(200, { items: [] });
    if (url.pathname === "/api/v1/desktop/auth/revoke") return new Response(null, { status: 204 });
    return json(404, { error: { code: "NOT_FOUND", message: "Not found." } });
  }) as typeof globalThis.fetch;
  return { calls, fetch, setChallenge: (c: string) => (challenge = c) };
}

async function setup(opts: { revoked?: boolean } = {}) {
  const dir = await mkdtemp(join(tmpdir(), "kiviro-ctl-"));
  const api = stubApi(opts);
  const opened: string[] = [];
  const emitted: AuthStateView[] = [];
  const tokens = new TokenStore(join(dir, "session.bin"), cipher);
  const ctl = new DesktopController({
    apiUrl: "http://api.test",
    version: "0.1.0",
    tokens,
    prefs: new PrefsStore(join(dir, "prefs.json")),
    openExternal: async (u) => {
      opened.push(u);
      api.setChallenge(new URL(u).searchParams.get("challenge")!);
    },
    emitAuth: (s) => emitted.push(s),
    fetch: api.fetch,
  });
  return { ctl, api, opened, emitted, tokens };
}

async function signIn(t: Awaited<ReturnType<typeof setup>>) {
  await t.ctl.beginSignIn();
  const state = new URL(t.opened.at(-1)!).searchParams.get("state");
  return t.ctl.handleProtocolUrl(`kiviro://auth?code=${"c".repeat(40)}&state=${state}`);
}

describe("desktop controller", () => {
  let t: Awaited<ReturnType<typeof setup>>;
  beforeEach(async () => {
    t = await setup();
  });

  it("signs in through the browser with PKCE and never gives the renderer the token", async () => {
    expect(await t.ctl.handlers()["auth:state"]!({})).toEqual({ signedIn: false });
    expect(await signIn(t)).toBe(true);
    const exchange = t.api.calls.find((c) => c.path.endsWith("/exchange"))!;
    expect(Object.keys(exchange.body as object).sort()).toEqual(["code", "verifier"]);
    expect(t.opened[0]).not.toContain((exchange.body as { verifier: string }).verifier);
    const state = t.emitted.at(-1)!;
    expect(state).toMatchObject({ signedIn: true, workspaceId: WS, user: { name: "Ada" } });
    const handlers = t.ctl.handlers();
    const results = [
      state,
      await handlers["auth:state"]!({}),
      await handlers["interviews:list"]!({ range: "today" }),
      await handlers["settings:get"]!({}),
    ];
    expect(JSON.stringify(results)).not.toContain(TOKEN);
  });

  it("sends the bearer token and the KiviroDesktop User-Agent on every API call", async () => {
    await signIn(t);
    await t.ctl.handlers()["interviews:list"]!({ range: "week" });
    const list = t.api.calls.find((c) => c.path.includes("/desktop/interviews"))!;
    expect(list.path).toContain("range=week");
    expect(list.headers.get("user-agent")).toBe("KiviroDesktop/0.1.0");
    expect(list.headers.get("authorization")).toBe(`Bearer ${TOKEN}`);
  });

  it("refuses a callback with another state, and a replay after use", async () => {
    await t.ctl.beginSignIn();
    expect(await t.ctl.handleProtocolUrl(`kiviro://auth?code=${"c".repeat(40)}&state=nope`)).toBe(
      false,
    );
    const state = new URL(t.opened.at(-1)!).searchParams.get("state");
    const url = `kiviro://auth?code=${"c".repeat(40)}&state=${state}`;
    expect(await t.ctl.handleProtocolUrl(url)).toBe(true);
    expect(await t.ctl.handleProtocolUrl(url)).toBe(false);
  });

  it("signs out on a revoked token and says so", async () => {
    await signIn(t);
    const revoked = await setup({ revoked: true });
    await revoked.tokens.set(TOKEN);
    await expect(revoked.ctl.handlers()["interviews:list"]!({ range: "today" })).rejects.toThrow();
    expect(await revoked.tokens.get()).toBeNull();
    expect(revoked.emitted.at(-1)).toEqual({ signedIn: false, reason: "revoked" });
  });

  it("revokes the session on sign-out and forgets the token", async () => {
    await signIn(t);
    expect(await t.ctl.handlers()["auth:signOut"]!({})).toEqual({
      signedIn: false,
      reason: "signed_out",
    });
    expect(t.api.calls.some((c) => c.path.endsWith("/revoke"))).toBe(true);
    expect(await t.tokens.get()).toBeNull();
  });
});
