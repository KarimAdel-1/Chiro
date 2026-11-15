import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { getInterviewCv } from "@/server/services/interviews";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), interviewId: z.uuid() });

/**
 * The CV text and fact spans of the profile the plan read (Req 15.2), for plan readers only.
 * No storage key, file URL or download. Audited (`interview.cv_viewed`).
 */
export const GET = withApi({
  permission: "interviews.read",
  params,
  handler: async ({ scope, workspace, params }) =>
    getInterviewCv(scope, workspace.role, params.interviewId),
});
