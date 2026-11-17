import { EmptyBody } from "@ii/validation";
import { noContent, withApi } from "@/server/api/with-api";
import { revokeDesktopSession } from "@/server/services/desktop-auth";

export const dynamic = "force-dynamic";

/** Sign the desktop app out: revoke the session behind its bearer token (spec 06 Req 1.5). */
export const POST = withApi({
  access: "authenticated",
  body: EmptyBody,
  handler: async ({ req, user, db }) => {
    await revokeDesktopSession(
      db,
      user.id,
      req.headers.get("authorization"),
      req.headers.get("user-agent"),
    );
    return noContent();
  },
});
