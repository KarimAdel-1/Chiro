import { ChunkUrlsBody, MediaChannel } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { chunkUrls } from "@/server/services/live-sessions";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid(), channel: MediaChannel });

/** Up to 20 chunk descriptors → presigned PUT URLs with the size signed, or "stored" (Req 11). */
export const POST = withApi({
  permission: "sessions.run",
  params,
  body: ChunkUrlsBody,
  handler: async ({ scope, params, body }) =>
    chunkUrls(scope, params.sessionId, params.channel, body),
});
