import { z } from "zod";
import { created, withApi } from "@/server/api/with-api";
import { createRubricVersion } from "@/server/services/rubrics";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), roleId: z.uuid() });

/** New draft version, copied from the latest (Req 4.3). */
export const POST = withApi({
  permission: "roles.manage",
  params,
  handler: async ({ scope, workspace, params }) =>
    created({ rubric: await createRubricVersion(scope, workspace.role, params.roleId) }),
});
