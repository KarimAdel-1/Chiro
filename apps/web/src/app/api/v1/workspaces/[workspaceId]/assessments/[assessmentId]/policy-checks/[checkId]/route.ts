import { z } from "zod";
import { ConfirmPolicyCheck } from "@ii/validation";
import { withApi } from "@/server/api/with-api";
import { reviewPolicyCheck } from "@/server/services/assessments";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), assessmentId: z.uuid(), checkId: z.uuid() });

/** Confirm a must-have or knock-out result (D11); knock-out flags update, the score doesn't. */
export const PATCH = withApi({
  permission: "assessments.review",
  params,
  body: ConfirmPolicyCheck,
  handler: async ({ scope, workspace, params, body }) =>
    reviewPolicyCheck(scope, workspace.role, params.assessmentId, params.checkId, body),
});
