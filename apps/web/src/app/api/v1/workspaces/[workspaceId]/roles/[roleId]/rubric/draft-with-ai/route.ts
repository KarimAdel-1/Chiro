import { DraftRubricWithAiInput } from "@ii/validation";
import { z } from "zod";
import { json, withApi } from "@/server/api/with-api";
import { draftRubricWithAi } from "@/server/services/rubrics";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), roleId: z.uuid() });

/**
 * Start an AI rubric draft (spec 04 Req 5). 202: the worker drafts it; the rubric screen shows
 * progress and then the new draft version.
 */
export const POST = withApi({
  permission: "roles.manage",
  params,
  body: DraftRubricWithAiInput,
  handler: async ({ scope, workspace, params, body }) => {
    const res = await draftRubricWithAi(scope, workspace.role, params.roleId, body.requestId);
    return json(res, { status: res.created ? 202 : 200 });
  },
});
