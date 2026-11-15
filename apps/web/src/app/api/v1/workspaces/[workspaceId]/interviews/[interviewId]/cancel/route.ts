import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { cancelInterviewById } from "@/server/services/interviews";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), interviewId: z.uuid() });

/** Cancel a `scheduled` interview (D10: final; the plan stays readable). No body. */
export const POST = withApi({
  permission: "interviews.manage",
  params,
  handler: async ({ scope, workspace, params }) => ({
    interview: await cancelInterviewById(scope, workspace.role, params.interviewId),
  }),
});
