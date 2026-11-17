import { SessionRecordBody } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { storeRecord } from "@/server/services/live-sessions";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid() });

/** The session record, once (spec 06 Req 25): counts and codes only, never text or audio. */
export const POST = withApi({
  permission: "sessions.run",
  params,
  body: SessionRecordBody,
  handler: async ({ scope, params, body }) => storeRecord(scope, params.sessionId, body),
});
