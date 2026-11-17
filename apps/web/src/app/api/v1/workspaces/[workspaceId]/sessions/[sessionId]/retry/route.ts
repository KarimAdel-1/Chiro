import { EmptyBody } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { retrySession } from "@/server/services/live-sessions";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid() });

/** Retry a failed sync: `failed` → `syncing` (spec 06 Req 6). */
export const POST = withApi({
  permission: "sessions.run",
  params,
  body: EmptyBody,
  handler: async ({ scope, params }) => retrySession(scope, params.sessionId),
});
