import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { publishRubricVersion } from "@/server/services/rubrics";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), roleId: z.uuid(), versionId: z.uuid() });

export const POST = withApi({
  permission: "roles.manage",
  params,
  handler: async ({ scope, workspace, params }) => ({
    rubric: await publishRubricVersion(scope, workspace.role, params.roleId, params.versionId),
  }),
});
