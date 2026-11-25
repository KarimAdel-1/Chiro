import { createHash, randomBytes } from "node:crypto";

/**
 * PKCE S256 for the desktop sign-in (spec 06 Req 1, D1). The verifier never leaves main; the
 * browser sees only the challenge and the state.
 */

const b64url = (b: Buffer) => b.toString("base64url");

export type Pkce = { verifier: string; challenge: string; state: string };

export function createPkce(): Pkce {
  const verifier = b64url(randomBytes(48)); // 64 characters
  return {
    verifier,
    challenge: b64url(createHash("sha256").update(verifier).digest()),
    state: b64url(randomBytes(24)),
  };
}

export function signInUrl(apiUrl: string, p: Pick<Pkce, "challenge" | "state">): string {
  const u = new URL("/desktop/sign-in", apiUrl);
  u.searchParams.set("challenge", p.challenge);
  u.searchParams.set("state", p.state);
  return u.toString();
}

/**
 * Parse `kiviro://auth?code=…&state=…`. Anything else, or a state that doesn't match the pending
 * sign-in, is refused (a link opened by another page can't sign the app in).
 */
export function parseAuthCallback(
  url: string,
  expectedState: string | null,
): { ok: true; code: string } | { ok: false; reason: "not_auth" | "state_mismatch" | "malformed" } {
  let u: URL;
  try {
    u = new URL(url);
  } catch {
    return { ok: false, reason: "malformed" };
  }
  if (u.protocol !== "kiviro:" || u.hostname !== "auth") return { ok: false, reason: "not_auth" };
  const code = u.searchParams.get("code");
  const state = u.searchParams.get("state");
  if (!code || !/^[A-Za-z0-9_-]{32,128}$/.test(code)) return { ok: false, reason: "malformed" };
  if (!expectedState || state !== expectedState) return { ok: false, reason: "state_mismatch" };
  return { ok: true, code };
}
