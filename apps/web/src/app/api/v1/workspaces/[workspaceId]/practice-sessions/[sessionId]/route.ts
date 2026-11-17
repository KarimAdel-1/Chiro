import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { getPracticeSessionView } from "@/server/services/practice";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), sessionId: z.uuid() });

/** The caller's own practice session with its transcript (spec 06 Req 32, 33.2). */
export const GET = withApi({
  permission: "practice.run",
  params,
  handler: async ({ scope, params }) => ({
    session: await getPracticeSessionView(scope, params.sessionId),
  }),
});
