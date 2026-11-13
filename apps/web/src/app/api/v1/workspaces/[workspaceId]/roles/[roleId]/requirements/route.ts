import { ReplaceRequirementsInput } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { replaceRoleRequirements } from "@/server/services/roles";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), roleId: z.uuid() });

export const PUT = withApi({
  permission: "roles.manage",
  params,
  body: ReplaceRequirementsInput,
  handler: async ({ scope, workspace, params, body }) => ({
    requirements: await replaceRoleRequirements(scope, workspace.role, params.roleId, body),
  }),
});
