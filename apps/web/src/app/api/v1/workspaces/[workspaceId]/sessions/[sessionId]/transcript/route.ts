import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { getTranscript } from "@/server/services/playback";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid() });

/** Transcript, flags, notes and paused gaps for playback (spec 06 Req 27). */
export const GET = withApi({
  permission: "recordings.play",
  params,
  handler: async ({ scope, workspace, params }) => ({
    transcript: await getTranscript(scope, workspace.role, params.sessionId),
  }),
});
