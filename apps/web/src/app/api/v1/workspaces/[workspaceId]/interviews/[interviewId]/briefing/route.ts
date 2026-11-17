import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { getBriefing } from "@/server/services/live-sessions";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), interviewId: z.uuid() });

/** The interviewer-only briefing (spec 06 Req 3): no score, rating or ranking; audited. */
export const GET = withApi({
  permission: "sessions.run",
  params,
  handler: async ({ scope, workspace, params }) => ({
    briefing: await getBriefing(scope, workspace.role, params.interviewId),
  }),
});
