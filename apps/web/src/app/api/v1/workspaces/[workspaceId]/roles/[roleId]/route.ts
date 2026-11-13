import { UpdateRoleInput } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { getRoleDetail, updateRoleDetails } from "@/server/services/roles";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), roleId: z.uuid() });

export const GET = withApi({
  permission: "roles.read",
  params,
  handler: async ({ scope, workspace, params }) => ({
    role: await getRoleDetail(scope, workspace.role, params.roleId),
  }),
});

export const PATCH = withApi({
  permission: "roles.manage",
  params,
  body: UpdateRoleInput,
  handler: async ({ scope, workspace, params, body }) => ({
    role: await updateRoleDetails(scope, workspace.role, params.roleId, body),
  }),
});
