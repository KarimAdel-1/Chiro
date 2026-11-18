import { z } from "zod";
import { StartAssessment } from "@ii/validation";
import { withApi } from "@/server/api/with-api";
import { getSessionAssessment, startSessionAssessment } from "@/server/services/assessments";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid() });

/** The analysis state and the review of a session (spec 03 Req 11.2, D7). */
export const GET = withApi({
  permission: "assessments.read",
  params,
  handler: async ({ scope, workspace, params }) =>
    getSessionAssessment(scope, workspace.role, params.sessionId),
});

/** Run the analysis, try again, or re-run (D1): reviewers only. */
export const POST = withApi({
  permission: "assessments.review",
  params,
  body: StartAssessment,
  handler: async ({ scope, workspace, params, body, requestId }) =>
    startSessionAssessment(scope, workspace.role, params.sessionId, body, requestId),
});
