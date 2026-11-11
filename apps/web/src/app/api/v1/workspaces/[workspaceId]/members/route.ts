import { withApi, workspaceParams } from "@/server/api/with-api";
import { listMembersView } from "@/server/services/members";

export const dynamic = "force-dynamic";

export const GET = withApi({
  permission: "members.read",
  params: workspaceParams,
  handler: async ({ scope, user }) => ({ members: await listMembersView(scope, user.id) }),
});
