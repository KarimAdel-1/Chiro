import { EmptyBody } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { endPractice } from "@/server/services/practice";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid() });

/** End a practice interview: `in_progress` → `completed` (spec 06 Req 6, 32). Idempotent. */
export const POST = withApi({
  permission: "practice.run",
  params,
  body: EmptyBody,
  handler: async ({ scope, params }) => {
    const s = await endPractice(scope, params.sessionId);
    return { session: { id: s.id, status: s.status } };
  },
});
