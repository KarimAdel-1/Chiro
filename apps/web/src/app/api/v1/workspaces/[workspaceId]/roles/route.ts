import { CreateRoleInput, RoleListQuery } from "@ii/validation";
import { created, withApi, workspaceParams } from "@/server/api/with-api";
import { createRole, listRoleCards } from "@/server/services/roles";

export const dynamic = "force-dynamic";

export const GET = withApi({
  permission: "roles.read",
  params: workspaceParams,
  query: RoleListQuery,
  handler: async ({ scope, workspace, query }) => ({
    roles: await listRoleCards(scope, workspace.role, query),
  }),
});

export const POST = withApi({
  permission: "roles.manage",
  params: workspaceParams,
  body: CreateRoleInput,
  handler: async ({ scope, body }) => created({ role: await createRole(scope, body) }),
});
