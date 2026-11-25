import { createHash } from "node:crypto";
import { DesktopSignInQuery } from "@ii/validation/api/desktop";
import { describe, expect, it } from "vitest";
import { createPkce, parseAuthCallback, signInUrl } from "../src/main/pkce";

describe("PKCE sign-in (Req 1, D1)", () => {
  it("makes an S256 challenge the web sign-in page accepts", () => {
    const p = createPkce();
    expect(p.challenge).toBe(createHash("sha256").update(p.verifier).digest("base64url"));
    const u = new URL(signInUrl("http://localhost:3000", p));
    expect(u.pathname).toBe("/desktop/sign-in");
    expect(
      DesktopSignInQuery.safeParse({
        challenge: u.searchParams.get("challenge"),
        state: u.searchParams.get("state"),
      }).success,
    ).toBe(true);
    expect(u.toString()).not.toContain(p.verifier);
  });

  it("accepts only kiviro://auth with the pending state", () => {
    const code = "c".repeat(43);
    expect(parseAuthCallback(`kiviro://auth?code=${code}&state=s1`, "s1")).toEqual({
      ok: true,
      code,
    });
    expect(parseAuthCallback(`kiviro://auth?code=${code}&state=s2`, "s1")).toMatchObject({
      reason: "state_mismatch",
    });
    expect(parseAuthCallback(`kiviro://auth?code=${code}&state=s1`, null)).toMatchObject({
      reason: "state_mismatch",
    });
    expect(parseAuthCallback(`kiviro://other?code=${code}&state=s1`, "s1")).toMatchObject({
      reason: "not_auth",
    });
    expect(parseAuthCallback("https://auth?code=x", "s1")).toMatchObject({ reason: "not_auth" });
    expect(parseAuthCallback("kiviro://auth?code=bad!&state=s1", "s1")).toMatchObject({
      reason: "malformed",
    });
  });
});
