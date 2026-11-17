import { MediaChannel } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { mediaState } from "@/server/services/live-sessions";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid(), channel: MediaChannel });

/** Upload state of one channel: verified, missing, manifest (spec 06 Req 11). */
export const GET = withApi({
  permission: "sessions.run",
  params,
  handler: async ({ scope, params }) => mediaState(scope, params.sessionId, params.channel),
});
