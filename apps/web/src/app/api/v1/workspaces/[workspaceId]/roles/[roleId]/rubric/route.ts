import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { getRubric } from "@/server/services/rubrics";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), roleId: z.uuid() });

export const GET = withApi({
  permission: "roles.read",
  params,
  handler: async ({ scope, workspace, params }) => ({
    rubric: await getRubric(scope, workspace.role, params.roleId),
  }),
});
