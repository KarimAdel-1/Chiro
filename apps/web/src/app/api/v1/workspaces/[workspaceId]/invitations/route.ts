import { InviteMemberInput } from "@ii/validation";
import { created, withApi, workspaceParams } from "@/server/api/with-api";
import { sendInBackground } from "@/server/email";
import { getEnv } from "@/server/env";
import { createInvitation, listInvitations } from "@/server/services/invitations";

export const dynamic = "force-dynamic";

export const GET = withApi({
  permission: "members.invite",
  params: workspaceParams,
  handler: async ({ scope }) => ({ invitations: await listInvitations(scope) }),
});

/**
 * Create an invitation. The link is returned once (copy button) and emailed after the
 * transaction commits, so a rolled-back invitation never sends an email.
 */
export const POST = withApi({
  permission: "members.invite",
  params: workspaceParams,
  body: InviteMemberInput,
  handler: async ({ scope, user, body, afterCommit }) => {
    const result = await createInvitation(scope, user, body, getEnv().APP_URL);
    afterCommit(() => sendInBackground(result.email));
    return created({ invitation: result.invitation, inviteUrl: result.inviteUrl });
  },
});
