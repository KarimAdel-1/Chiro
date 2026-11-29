import type { Scope } from "@ii/database";
import { CreateRoleInput, RoleListQuery } from "@ii/validation";
import { aiEnabled } from "@/server/ai";
import { created, withApi, workspaceParams } from "@/server/api/with-api";
import { createRole, listRoleCards } from "@/server/services/roles";
import { draftRubricWithAi } from "@/server/services/rubrics";

export const dynamic = "force-dynamic";

/** A job description long enough for the AI to draft a scorecard from. */
const DRAFTABLE_CHARS = 80;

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
  handler: async ({ scope, workspace, body, requestId }) => {
    const role = await createRole(scope, body);
    // A new role with a job description gets its AI scorecard draft started straight away,
    // so nobody has to find "Draft with AI". In a savepoint: if it can't start (AI off, over
    // budget), the role is still created and the button stays available.
    let rubricDraftStarted = false;
    if (aiEnabled() && body.description.trim().length >= DRAFTABLE_CHARS) {
      try {
        await scope.tx.transaction(async (tx) => {
          await draftRubricWithAi({ ...scope, tx } as Scope, workspace.role, role.id, requestId);
        });
        rubricDraftStarted = true;
      } catch {
        rubricDraftStarted = false;
      }
    }
    return created({ role, rubricDraftStarted });
  },
});
