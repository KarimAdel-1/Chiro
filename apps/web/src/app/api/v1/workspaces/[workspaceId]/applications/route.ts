import { CreateApplicationInput } from "@ii/validation";
import { created, withApi, workspaceParams } from "@/server/api/with-api";
import { createApplication } from "@/server/services/applications";

export const dynamic = "force-dynamic";

export const POST = withApi({
  permission: "candidates.manage",
  params: workspaceParams,
  body: CreateApplicationInput,
  handler: async ({ scope, workspace, body }) =>
    created({ application: await createApplication(scope, workspace.role, body) }),
});
