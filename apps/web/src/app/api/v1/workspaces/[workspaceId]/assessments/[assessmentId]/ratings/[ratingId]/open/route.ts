import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { openRating } from "@/server/services/assessments";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), assessmentId: z.uuid(), ratingId: z.uuid() });

/** Record that the reviewer opened a rating (FR-611). */
export const POST = withApi({
  permission: "assessments.review",
  params,
  handler: async ({ scope, workspace, params }) =>
    openRating(scope, workspace.role, params.assessmentId, params.ratingId),
});
