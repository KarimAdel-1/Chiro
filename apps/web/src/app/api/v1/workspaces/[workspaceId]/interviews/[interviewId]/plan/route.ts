import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { getPlan } from "@/server/services/plans";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), interviewId: z.uuid() });

/** The plan with its items and status; `{ planVisible: false }` for hiring managers (D3). */
export const GET = withApi({
  permission: "interviews.read",
  params,
  handler: async ({ scope, workspace, params }) =>
    getPlan(scope, workspace.role, params.interviewId),
});
