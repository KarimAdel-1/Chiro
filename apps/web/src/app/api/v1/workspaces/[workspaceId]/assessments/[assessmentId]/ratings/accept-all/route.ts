import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { acceptAllAssessmentRatings } from "@/server/services/assessments";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), assessmentId: z.uuid() });

/** "Accept all": only after every rating was opened (FR-611). */
export const POST = withApi({
  permission: "assessments.review",
  params,
  handler: async ({ scope, workspace, params }) =>
    acceptAllAssessmentRatings(scope, workspace.role, params.assessmentId),
});
