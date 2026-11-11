import { ChangeRoleInput } from "@ii/validation";
import { z } from "zod";
import { noContent, withApi } from "@/server/api/with-api";
import { changeMemberRole, removeMember } from "@/server/services/members";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), membershipId: z.uuid() });

export const PATCH = withApi({
  permission: "members.update_role",
  params,
  body: ChangeRoleInput,
  handler: async ({ scope, params, body }) => ({
    member: {
      membershipId: params.membershipId,
      ...(await changeMemberRole(scope, params.membershipId, body.role)),
    },
  }),
});

export const DELETE = withApi({
  permission: "members.remove",
  params,
  handler: async ({ scope, params }) => {
    await removeMember(scope, params.membershipId);
    return noContent();
  },
});
