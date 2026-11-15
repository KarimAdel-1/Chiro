import { GeneratePlan } from "@ii/validation";
import { z } from "zod";
import { json, withApi } from "@/server/api/with-api";
import { generatePlan } from "@/server/services/plans";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), interviewId: z.uuid() });

/**
 * "Generate plan", "Generate more", "Regenerate plan" (Req 4.1). 202: the worker generates it;
 * the prep page polls the status. The request ID is the idempotency key, so a retried request
 * returns the same run (200) and a new click starts a new one.
 */
export const POST = withApi({
  permission: "plans.edit",
  params,
  body: GeneratePlan,
  handler: async ({ scope, workspace, params, body, requestId }) => {
    const res = await generatePlan(scope, workspace.role, params.interviewId, body, requestId);
    return json(
      { prepStatus: res.prepStatus, runId: res.runId },
      { status: res.created ? 202 : 200 },
    );
  },
});
