import { z } from "zod";

/**
 * Who is connecting. The web app owns sessions (Better Auth, ADR-005), so the realtime service
 * asks it, instead of duplicating cookie and secret handling. The same interface lets tests
 * plug in a fake, and lets the desktop app's token flow replace this later.
 */
export type SessionIdentity = { userId: string };

export interface SessionVerifier {
  /** Returns the identity for these upgrade-request headers, or null. Never throws for "signed out". */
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
    try {
      const res = await fetch(new URL("/api/v1/me", this.appUrl), {
        headers: {
          ...(headers.cookie ? { cookie: headers.cookie } : {}),
          ...(headers.authorization ? { authorization: headers.authorization } : {}),
        },
        cache: "no-store",
        signal: AbortSignal.timeout(this.timeoutMs),
      });
      if (!res.ok) return null;
      const parsed = MeResponse.safeParse(await res.json());
      return parsed.success ? { userId: parsed.data.user.id } : null;
    } catch {
      // Web app unreachable or slow: fail closed.
      return null;
    }
  }
}
