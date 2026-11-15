import { AddPlanItem } from "@ii/validation";
import { z } from "zod";
import { created, withApi } from "@/server/api/with-api";
import { addPlanItem } from "@/server/services/plans";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), interviewId: z.uuid() });

/** Add a question by hand (Req 7.1); its text passes the blocklist (Req 6.6). */
export const POST = withApi({
  permission: "plans.edit",
  params,
  body: AddPlanItem,
  handler: async ({ scope, workspace, params, body }) =>
    created(await addPlanItem(scope, workspace.role, params.interviewId, body)),
});
