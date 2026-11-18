import { z } from "zod";
import { ConfirmRating } from "@ii/validation";
import { withApi } from "@/server/api/with-api";
import { confirmAssessmentRating } from "@/server/services/assessments";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), assessmentId: z.uuid(), ratingId: z.uuid() });

/** Confirm or change a rating; a change needs a reason (FR-604). The confirmed score updates. */
export const PATCH = withApi({
  permission: "assessments.review",
  params,
  body: ConfirmRating,
  handler: async ({ scope, workspace, params, body }) =>
    confirmAssessmentRating(scope, workspace.role, params.assessmentId, params.ratingId, body),
});
