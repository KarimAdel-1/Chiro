import { WorkspacePolicyInput } from "@ii/validation";
import { withApi, workspaceParams } from "@/server/api/with-api";
import { getWorkspacePolicy, updateWorkspacePolicy } from "@/server/services/policies";

export const dynamic = "force-dynamic";

/** The workspace hiring policy (spec 03 Req 1): read by any member. */
export const GET = withApi({
  permission: "workspace.read",
  params: workspaceParams,
  handler: async ({ scope, workspace }) => ({
    policy: await getWorkspacePolicy(scope, workspace.role),
  }),
});

/** Save a new version: owners, or recruiters when allowed (D6, checked in the service). */
export const PUT = withApi({
  permission: "workspace.read",
  params: workspaceParams,
  body: WorkspacePolicyInput,
  handler: async ({ scope, workspace, body }) => ({
    policy: await updateWorkspacePolicy(scope, workspace.role, body),
  }),
});
