import { AddPlanTemplates } from "@ii/validation";
import { z } from "zod";
import { created, withApi } from "@/server/api/with-api";
import { addTemplateQuestions } from "@/server/services/plans";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), interviewId: z.uuid() });

/** "Add template questions" (Req 8.5): code-built, no model; works with AI off. */
export const POST = withApi({
  permission: "plans.edit",
  params,
  body: AddPlanTemplates,
  handler: async ({ scope, workspace, params, body }) =>
    created(await addTemplateQuestions(scope, workspace.role, params.interviewId, body)),
});
