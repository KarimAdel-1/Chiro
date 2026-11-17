import { StartSessionBody } from "@ii/validation";
import { z } from "zod";
import { created, withApi } from "@/server/api/with-api";
import { startSession } from "@/server/services/live-sessions";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), interviewId: z.uuid() });

/** Bind the consent and start the session (spec 06 Req 5–6): one active session per interview. */
export const POST = withApi({
  permission: "sessions.run",
  params,
  body: StartSessionBody,
  handler: async ({ scope, workspace, params, body }) =>
    created(await startSession(scope, workspace.role, params.interviewId, body)),
});
