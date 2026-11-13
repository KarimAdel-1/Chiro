import { SaveRubricInput } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { saveRubricDraft } from "@/server/services/rubrics";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), roleId: z.uuid(), versionId: z.uuid() });

/** Replace the competencies of the latest draft; locked versions → 409 RUBRIC_LOCKED. */
export const PUT = withApi({
  permission: "roles.manage",
  params,
  body: SaveRubricInput,
  handler: async ({ scope, workspace, params, body }) => ({
    rubric: await saveRubricDraft(scope, workspace.role, params.roleId, params.versionId, body),
  }),
});
