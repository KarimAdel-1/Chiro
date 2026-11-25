import { z } from "zod";

/** Desktop sign-in and list contracts (spec 06 Req 1–2, D1). */

const base64url = z.string().regex(/^[A-Za-z0-9_-]+$/);

/** PKCE S256: the challenge is base64url(sha256(verifier)), 43 characters. */
export const DesktopSignInQuery = z.strictObject({
  challenge: base64url.length(43),
  state: base64url.min(16).max(128),
});
export type DesktopSignInQuery = z.infer<typeof DesktopSignInQuery>;

export const DesktopExchangeBody = z.strictObject({
  code: base64url.min(32).max(128),
  verifier: base64url.min(43).max(128),
});
export type DesktopExchangeBody = z.infer<typeof DesktopExchangeBody>;

export const DesktopExchangeResponse = z.strictObject({
  token: z.string().min(1),
  expiresAt: z.iso.datetime(),
  user: z.strictObject({ id: z.string(), name: z.string(), email: z.email() }),
});
export type DesktopExchangeResponse = z.infer<typeof DesktopExchangeResponse>;

export const DesktopInterviewsQuery = z.strictObject({
  range: z.enum(["today", "week"]).default("today"),
});
export type DesktopInterviewsQuery = z.infer<typeof DesktopInterviewsQuery>;

/** Only the list fields (Req 2.3): no CV text, storage key or score. */
export const DesktopInterviewItem = z.strictObject({
  id: z.uuid(),
  scheduledAt: z.iso.datetime(),
  plannedDurationMin: z.int(),
  candidateName: z.string(),
  roleTitle: z.string(),
  roundLabel: z.string(),
  status: z.enum(["scheduled", "in_progress"]),
  inProgressElsewhere: z.boolean(),
});
export type DesktopInterviewItem = z.infer<typeof DesktopInterviewItem>;

export const DESKTOP_USER_AGENT_PREFIX = "KiviroDesktop/";
