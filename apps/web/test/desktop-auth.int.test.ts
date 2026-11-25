import { createHash, randomBytes } from "node:crypto";
import { createDatabase, insertDesktopCode, upsertUser } from "@ii/database";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as exchangeRoute from "@/app/api/v1/desktop/auth/exchange/route";
import { getBetterAuth } from "@/server/auth/better-auth";
import { getDesktopPresence, revokeAllDesktopSessions } from "@/server/services/desktop-auth";
import { call } from "./helpers";

/** Spec 06 task 17.4: desktop sign-in codes, PKCE and bearer sessions. */

const urls = inject("db");
const app = createDatabase(urls.appUrl, { max: 3 });
let userId: string;
let authId: string;

const s256 = (v: string) => createHash("sha256").update(v).digest("base64url");
const hash = (s: string) => createHash("sha256").update(s).digest("hex");

async function code(opts: { ttl?: number } = {}) {
  const verifier = randomBytes(32).toString("base64url");
  const c = randomBytes(32).toString("base64url");
  await insertDesktopCode(app.db, {
    codeHash: hash(c),
    userId,
    codeChallenge: s256(verifier),
    ttlSeconds: opts.ttl ?? 60,
  });
  return { code: c, verifier };
}

const exchange = (body: { code: string; verifier: string }) =>
  call(exchangeRoute.POST, {
    method: "POST",
    body,
    headers: { "user-agent": "KiviroDesktop/0.1.0 (win32)" },
  });

beforeAll(async () => {
  const ctx = await getBetterAuth().$context;
  const email = `desk${Date.now()}@test.dev`;
  const baUser = await ctx.internalAdapter.createUser(
    { email, name: "Desk User", emailVerified: true },
    { method: "admin" },
  );
  authId = baUser.id;
  userId = await upsertUser(app.db, { authProviderId: baUser.id, email });
});
afterAll(async () => {
  await app.close();
});

describe("desktop sign-in (Req 1, D1)", () => {
  it("exchanges a code and verifier once for a bearer session that Better Auth accepts", async () => {
    const c = await code();
    const res = await exchange(c);
    expect(res.status).toBe(200);
    const token = res.body.token as string;
    const session = await getBetterAuth().api.getSession({
      headers: new Headers({ authorization: `Bearer ${token}` }),
    });
    expect(session?.user.email).toMatch(/^desk/);

    const again = await exchange(c);
    expect(again.status).toBe(400);
    expect(again.body.error.code).toBe("DESKTOP_CODE_INVALID");

    // Revoked: the next call with the token is unauthenticated.
    const ctx = await getBetterAuth().$context;
    await ctx.internalAdapter.deleteSession(token);
    expect(
      await getBetterAuth().api.getSession({
        headers: new Headers({ authorization: `Bearer ${token}` }),
      }),
    ).toBeNull();
  });

  it("refuses a wrong verifier and an expired code", async () => {
    const c = await code();
    expect(
      (await exchange({ code: c.code, verifier: randomBytes(32).toString("base64url") })).status,
    ).toBe(400);
    // The failed attempt used the code up, too.
    expect((await exchange(c)).status).toBe(400);
    const old = await code({ ttl: -1 });
    expect((await exchange(old)).status).toBe(400);
  });

  it("refuses a malformed body", async () => {
    expect((await exchange({ code: "short", verifier: "x" })).status).toBe(400);
  });
});

describe("signing the desktop app out from the web (Req 1.7, 27.2)", () => {
  it("shows the app as signed in, then revokes every desktop session", async () => {
    const res = await exchange(await code());
    const token = res.body.token as string;
    expect(await getDesktopPresence(authId)).toMatchObject({ version: "0.1.0" });
    const r = await revokeAllDesktopSessions(app.db, { id: userId, authProviderId: authId });
    expect(r.revoked).toBeGreaterThanOrEqual(1);
    expect(
      await getBetterAuth().api.getSession({
        headers: new Headers({ authorization: `Bearer ${token}` }),
      }),
    ).toBeNull();
    expect(await getDesktopPresence(authId)).toBeNull();
    expect(
      (await revokeAllDesktopSessions(app.db, { id: userId, authProviderId: authId })).revoked,
    ).toBe(0);
  });
});
