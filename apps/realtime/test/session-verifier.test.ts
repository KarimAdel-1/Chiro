import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { VerifierUnavailable, WebSessionVerifier } from "../src/session-verifier";

const USER_ID = "33333333-3333-4333-8333-333333333333";

describe("WebSessionVerifier", () => {
  let web: Server;
  let verifier: WebSessionVerifier;
  const seen: { cookie?: string }[] = [];

  beforeAll(async () => {
    web = createServer((req, res) => {
      seen.push({ cookie: req.headers.cookie });
      res.setHeader("content-type", "application/json");
      if (req.headers.cookie === "session=valid") {
        res.end(JSON.stringify({ user: { id: USER_ID }, workspaces: [] }));
      } else if (req.headers.cookie === "session=garbage") {
        res.end("<html>not json</html>");
      } else if (req.headers.cookie === "session=shape") {
        res.end(JSON.stringify({ user: { id: "not-a-uuid" } }));
      } else {
        res.statusCode = 401;
        res.end(JSON.stringify({ error: { code: "UNAUTHENTICATED" } }));
      }
    });
    await new Promise<void>((r) => web.listen(0, "127.0.0.1", r));
    verifier = new WebSessionVerifier(`http://127.0.0.1:${(web.address() as AddressInfo).port}`);
  });
  afterAll(() => new Promise<void>((r) => web.close(() => r())));

  it("returns the user for a valid session and forwards the cookie", async () => {
    expect(await verifier.verify({ cookie: "session=valid" })).toEqual({ userId: USER_ID });
    expect(seen.at(-1)?.cookie).toBe("session=valid");
  });

  it("returns null for a rejected session", async () => {
    expect(await verifier.verify({ cookie: "session=expired" })).toBeNull();
  });

  it("returns null without calling the web app when there are no credentials", async () => {
    const before = seen.length;
    expect(await verifier.verify({})).toBeNull();
    expect(seen.length).toBe(before);
  });

  it.each(["session=garbage", "session=shape"])(
    "fails closed on a bad response (%s)",
    async (c) => {
      expect(await verifier.verify({ cookie: c })).toBeNull();
    },
  );

  it("an unreachable web app is 'unavailable', not 'signed out' (the upgrade still fails closed)", async () => {
    const down = new WebSessionVerifier("http://127.0.0.1:1", 500);
    await expect(down.verify({ cookie: "session=valid" })).rejects.toBeInstanceOf(
      VerifierUnavailable,
    );
  });
});
