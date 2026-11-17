import { withApi } from "@/server/api/with-api";
import { revokeAllDesktopSessions } from "@/server/services/desktop-auth";

export const dynamic = "force-dynamic";

/** Sign the desktop app out everywhere, from the web (spec 06 Req 1.7). */
export const DELETE = withApi({
  access: "authenticated",
  handler: async ({ user, db }) => revokeAllDesktopSessions(db, user),
});
