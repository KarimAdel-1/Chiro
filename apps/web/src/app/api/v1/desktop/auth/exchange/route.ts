import { DesktopExchangeBody } from "@ii/validation";
import { withApi } from "@/server/api/with-api";
import { getDb } from "@/server/db";
import { rateLimit } from "@/server/rate-limit";
import { exchangeDesktopCode } from "@/server/services/desktop-auth";

export const dynamic = "force-dynamic";

/**
 * Desktop sign-in, step 2 (spec 06 Req 1): a one-time code plus the PKCE verifier → a Better Auth
 * session token for the `bearer` plugin. Public: the code is the credential. A reused, expired or
 * mismatched code answers DESKTOP_CODE_INVALID.
 */
export const POST = withApi({
  access: "public",
  body: DesktopExchangeBody,
  handler: async ({ req, body }) => {
    const ip = req.headers.get("cf-connecting-ip") ?? req.headers.get("x-forwarded-for") ?? "local";
    rateLimit(`desktop-exchange:${ip}`, 10, 60_000);
    return exchangeDesktopCode(getDb(), {
      code: body.code,
      verifier: body.verifier,
      userAgent: req.headers.get("user-agent"),
    });
  },
});
