import { UpdateInterview } from "@ii/validation";
import { z } from "zod";
import { noContent, withApi } from "@/server/api/with-api";
import {
  getInterviewDetail,
  removeInterview,
  updateInterviewDetails,
} from "@/server/services/interviews";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), interviewId: z.uuid() });

/** The interview with the context its source chips open (Req 15.1); `planVisible` per D3. */
export const GET = withApi({
  permission: "interviews.read",
  params,
  handler: async ({ scope, workspace, params }) =>
    getInterviewDetail(scope, workspace.role, params.interviewId),
});

/** Reschedule or reassign a `scheduled` interview (Req 2.5). */
export const PATCH = withApi({
  permission: "interviews.manage",
  params,
  body: UpdateInterview,
  handler: async ({ scope, workspace, params, body }) => ({
    interview: await updateInterviewDetails(scope, workspace.role, params.interviewId, body),
  }),
});

/** Delete a `scheduled` or `cancelled` interview with its plan and prep runs (Req 12.3). */
export const DELETE = withApi({
  permission: "interviews.manage",
  params,
  handler: async ({ scope, workspace, params }) => {
    await removeInterview(scope, workspace.role, params.interviewId);
    return noContent();
  },
});
