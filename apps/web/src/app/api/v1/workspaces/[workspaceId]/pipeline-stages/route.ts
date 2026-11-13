import { ReplaceStagesInput } from "@ii/validation";
import { withApi, workspaceParams } from "@/server/api/with-api";
import { listStagesView, replaceStages } from "@/server/services/pipeline";

export const dynamic = "force-dynamic";

export const GET = withApi({
  permission: "roles.read",
  params: workspaceParams,
  handler: async ({ scope }) => ({ stages: await listStagesView(scope) }),
});

export const PUT = withApi({
  permission: "workspace.update",
  params: workspaceParams,
  body: ReplaceStagesInput,
  handler: async ({ scope, body }) => ({ stages: await replaceStages(scope, body) }),
});
