import { z } from "zod";
import { noContent, withApi } from "@/server/api/with-api";
import { revokeInvitationAudited } from "@/server/services/invitations";

export const dynamic = "force-dynamic";

export const DELETE = withApi({
  permission: "invitations.revoke",
  params: z.object({ workspaceId: z.uuid(), invitationId: z.uuid() }),
  handler: async ({ scope, params }) => {
    await revokeInvitationAudited(scope, params.invitationId);
    return noContent();
  },
});
