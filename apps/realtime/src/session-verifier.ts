import { z } from "zod";

/**
 * Who is connecting. The web app owns sessions (Better Auth, ADR-005), so the realtime service
 * asks it, instead of duplicating cookie and secret handling. The same interface lets tests
 * plug in a fake, and lets the desktop app's token flow replace this later.
 */
export type SessionIdentity = { userId: string };

/**
 * The web app couldn't answer (network error, timeout, 5xx). Not the same as "signed out": a
 * running socket keeps going through a short outage instead of losing its interview.
 */
export class VerifierUnavailable extends Error {
  constructor() {
    super("session check unavailable");
    this.name = "VerifierUnavailable";
  }
}

export interface SessionVerifier {
  /**
   * The identity for these headers, or null when the session isn't valid (signed out, revoked).
   * Throws `VerifierUnavailable` when the web app can't answer.
   */
  verify(headers: { cookie?: string; authorization?: string }): Promise<SessionIdentity | null>;
}

const MeResponse = z.object({ user: z.object({ id: z.uuid() }) });

/** Verifies a session by calling the web app's `GET /api/v1/me` with the caller's credentials. */
export class WebSessionVerifier implements SessionVerifier {
  constructor(
    private readonly appUrl: string,
    private readonly timeoutMs = 3000,
  ) {}

  async verify(headers: {
    cookie?: string;
    authorization?: string;
  }): Promise<SessionIdentity | null> {
    if (!headers.cookie && !headers.authorization) return null;
    let res: Response;
    try {
      res = await fetch(new URL("/api/v1/me", this.appUrl), {
        headers: {
          ...(headers.cookie ? { cookie: headers.cookie } : {}),
          ...(headers.authorization ? { authorization: headers.authorization } : {}),
        },
        cache: "no-store",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
    } catch {
      // Web app unreachable or slow: unknown, not "signed out" (callers decide; the upgrade
      // fails closed).
      throw new VerifierUnavailable();
    }
    if (res.status >= 500) throw new VerifierUnavailable();
    if (!res.ok) return null;
    const parsed = MeResponse.safeParse(await res.json().catch(() => null));
    return parsed.success ? { userId: parsed.data.user.id } : null;
  }
}
