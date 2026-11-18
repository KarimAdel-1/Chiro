import { RolePolicyInput } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { getRolePolicy, updateRolePolicy } from "@/server/services/policies";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), roleId: z.uuid() });

/** A role's policy and the effective policy (D5); anyone who can see the role. */
export const GET = withApi({
  permission: "roles.read",
  params,
  handler: async ({ scope, workspace, params }) => ({
    policy: await getRolePolicy(scope, workspace.role, params.roleId),
  }),
});

/** Save a new version of the role policy (D6, checked in the service). */
export const PUT = withApi({
  permission: "roles.read",
  params,
  body: RolePolicyInput,
  handler: async ({ scope, workspace, params, body }) => ({
    policy: await updateRolePolicy(scope, workspace.role, params.roleId, body),
  }),
});
