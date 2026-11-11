import { listMyWorkspaces } from "@ii/database";
import { withApi } from "@/server/api/with-api";

export const dynamic = "force-dynamic";

/** The signed-in user and the workspaces they belong to. 401 when signed out. */
export const GET = withApi({
  access: "authenticated",
  handler: async ({ user, db }) => {
    const workspaces = await listMyWorkspaces(db, user.id);
    return {
      user: { id: user.id, email: user.email, name: user.name, emailVerified: user.emailVerified },
      workspaces,
    };
  },
});
