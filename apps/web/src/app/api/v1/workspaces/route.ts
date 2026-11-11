import { listMyWorkspaces } from "@ii/database";
import { CreateWorkspaceInput } from "@ii/validation";
import { created, withApi } from "@/server/api/with-api";
import { createWorkspace } from "@/server/services/workspaces";

export const dynamic = "force-dynamic";

/** Workspaces the caller belongs to; never anyone else's (Req 5.2). */
export const GET = withApi({
  access: "authenticated",
  handler: async ({ user, db }) => ({ workspaces: await listMyWorkspaces(db, user.id) }),
});

/** Create a workspace; the caller becomes its owner (Req 5.1). */
export const POST = withApi({
  access: "authenticated",
  body: CreateWorkspaceInput,
  handler: async ({ user, db, body }) =>
    created({ workspace: await createWorkspace(db, user, body) }),
});
