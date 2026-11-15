import { InterviewListQuery, ScheduleInterview } from "@ii/validation";
import { created, withApi, workspaceParams } from "@/server/api/with-api";
import { listInterviewsFor, scheduleInterview } from "@/server/services/interviews";

export const dynamic = "force-dynamic";

/** Interviews the caller may see (spec 05 Req 1.3): all, their own, or their roles'. */
export const GET = withApi({
  permission: "interviews.read",
  params: workspaceParams,
  query: InterviewListQuery,
  handler: async ({ scope, workspace, query }) => listInterviewsFor(scope, workspace.role, query),
});

/**
 * Schedule an interview (Req 2.1–2.2): the rubric version is locked and, with AI on, the plan is
 * queued for the worker in the same transaction.
 */
export const POST = withApi({
  permission: "interviews.manage",
  params: workspaceParams,
  body: ScheduleInterview,
  handler: async ({ scope, workspace, body }) =>
    created(await scheduleInterview(scope, workspace.role, body)),
});
