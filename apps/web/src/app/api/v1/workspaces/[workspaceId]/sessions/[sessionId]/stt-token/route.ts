import { SttTokenBody } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { mintSessionToken } from "@/server/services/live-sessions";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid() });

/** One short-lived transcription secret for one channel (spec 06 Req 7). Never logged. */
export const POST = withApi({
  permission: "sessions.run",
  params,
  body: SttTokenBody,
  handler: async ({ scope, params, body }) =>
    mintSessionToken(scope, params.sessionId, body.channel),
});
