import { EmptyBody } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { endSession } from "@/server/services/live-sessions";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid() });

/** End: `in_progress` → `syncing` (spec 06 Req 6, 25). Idempotent. */
export const POST = withApi({
  permission: "sessions.run",
  params,
  body: EmptyBody,
  handler: async ({ scope, params }) => endSession(scope, params.sessionId),
});
