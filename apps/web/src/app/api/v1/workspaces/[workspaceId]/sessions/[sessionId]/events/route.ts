import { SessionEventsBody } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { appendEvents } from "@/server/services/live-sessions";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid() });

/** Append pause, resume, disconnect and quality events (spec 06 Req 12), idempotent by seq. */
export const POST = withApi({
  permission: "sessions.run",
  params,
  body: SessionEventsBody,
  handler: async ({ scope, params, body }) => appendEvents(scope, params.sessionId, body),
});
