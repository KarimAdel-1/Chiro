import { DesktopInterviewsQuery } from "@ii/validation";
import { withApi, workspaceParams } from "@/server/api/with-api";
import { listDesktopInterviews } from "@/server/services/live-sessions";

export const dynamic = "force-dynamic";

/** The desktop app's list: interviews the caller is assigned to (spec 06 Req 2, D2). */
export const GET = withApi({
  permission: "sessions.run",
  params: workspaceParams,
  query: DesktopInterviewsQuery,
  handler: async ({ scope, query }) => ({ items: await listDesktopInterviews(scope, query.range) }),
});
