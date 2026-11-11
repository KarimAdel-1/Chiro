import { AcceptInvitationInput } from "@ii/validation";
import { withApi } from "@/server/api/with-api";
import { acceptInvitation } from "@/server/services/invitations";

export const dynamic = "force-dynamic";

/** Accept an invitation with the one-time token from the link. */
export const POST = withApi({
  access: "authenticated",
  body: AcceptInvitationInput,
  handler: async ({ db, user, body }) => acceptInvitation(db, user, body.token),
});
