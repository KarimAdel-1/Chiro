import { RenameWorkspaceInput } from "@ii/validation";
import { withApi, workspaceParams } from "@/server/api/with-api";
import { readWorkspace, renameWorkspaceAudited } from "@/server/services/workspaces";

export const dynamic = "force-dynamic";

export const GET = withApi({
  permission: "workspace.read",
  params: workspaceParams,
  handler: async ({ scope, workspace }) => ({
    workspace: await readWorkspace(scope, workspace.role),
  }),
});

export const PATCH = withApi({
  permission: "workspace.update",
  params: workspaceParams,
  body: RenameWorkspaceInput,
  handler: async ({ scope, workspace, body }) => ({
    workspace: await renameWorkspaceAudited(scope, workspace.role, body.name),
  }),
});
