import { createHash, randomBytes } from "node:crypto";

/**
 * One-time invitation tokens (design.md "Invitation flow"): 32 random bytes, base64url. Only the
 * SHA-256 hash is stored; the raw token exists once, in the invite link.
 */
export function generateToken(): { token: string; tokenHash: string } {
  const token = randomBytes(32).toString("base64url");
  return { token, tokenHash: hashToken(token) };
}

export function hashToken(token: string): string {
  return createHash("sha256").update(token, "utf8").digest("hex");
}

export const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000;
