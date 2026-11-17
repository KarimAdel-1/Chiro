import { MediaChannel, MediaCompleteBody } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { completeMedia } from "@/server/services/live-sessions";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid(), channel: MediaChannel });

/** The channel's manifest; queues `media.finalize` (Req 11). UPLOAD_INCOMPLETE lists what's missing. */
export const POST = withApi({
  permission: "sessions.run",
  params,
  body: MediaCompleteBody,
  handler: async ({ scope, params, body }) =>
    completeMedia(scope, params.sessionId, params.channel, body),
});
