import { ReorderPlan } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { reorderPlan } from "@/server/services/plans";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), interviewId: z.uuid() });

/** Put the plan's questions in a new order (Req 7.1, keyboard reorder). */
export const PUT = withApi({
  permission: "plans.edit",
  params,
  body: ReorderPlan,
  handler: async ({ scope, workspace, params, body }) =>
    reorderPlan(scope, workspace.role, params.interviewId, body),
});
