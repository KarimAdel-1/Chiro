import { DeletePlanItemQuery, EditPlanItem } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { deletePlanItem, editPlanItem } from "@/server/services/plans";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), interviewId: z.uuid(), itemId: z.uuid() });

/** Edit, pin or change the kind of a question (Req 7.1–7.2). 409 `PLAN_STALE` on a stale save. */
export const PATCH = withApi({
  permission: "plans.edit",
  params,
  body: EditPlanItem,
  handler: async ({ scope, workspace, params, body }) =>
    editPlanItem(scope, workspace.role, params.interviewId, params.itemId, body),
});

/** Soft delete (Req 7.6). The revision travels in the query: DELETE has no body. */
export const DELETE = withApi({
  permission: "plans.edit",
  params,
  query: DeletePlanItemQuery,
  handler: async ({ scope, workspace, params, query }) =>
    deletePlanItem(scope, workspace.role, params.interviewId, params.itemId, query.revision),
});
