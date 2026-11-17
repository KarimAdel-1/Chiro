import { ConsentBody } from "@ii/validation";
import { z } from "zod";
import { created, withApi } from "@/server/api/with-api";
import { recordConsent } from "@/server/services/live-sessions";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), interviewId: z.uuid() });

/** Record the candidate's consent before capture (spec 06 Req 5): server time, audited. */
export const POST = withApi({
  permission: "sessions.run",
  params,
  body: ConsentBody,
  handler: async ({ scope, workspace, params, body }) =>
    created(await recordConsent(scope, workspace.role, params.interviewId, body)),
});
