import { PlaybackUrlBody } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { getPlaybackUrl } from "@/server/services/playback";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid() });

/** A 5-minute signed GET for one channel; audited as `recording.accessed` (Req 27). */
export const POST = withApi({
  permission: "recordings.play",
  params,
  body: PlaybackUrlBody,
  handler: async ({ scope, workspace, params, body }) =>
    getPlaybackUrl(scope, workspace.role, params.sessionId, body.channel),
});
