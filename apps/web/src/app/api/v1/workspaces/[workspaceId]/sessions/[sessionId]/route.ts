import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { getSessionView } from "@/server/services/live-sessions";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid() });

/** Session status and record, no text (spec 06 Req 26; D15). */
export const GET = withApi({
  permission: "sessions.read",
  params,
  handler: async ({ scope, workspace, params }) => ({
    session: await getSessionView(scope, workspace.role, params.sessionId),
  }),
});
