import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { getCandidateTimeline } from "@/server/services/timeline";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), candidateId: z.uuid() });

/** Candidate activity for the drawer and profile (Req 11.1). */
export const GET = withApi({
  permission: "candidates.read",
  params,
  handler: async ({ scope, workspace, params }) => ({
    events: await getCandidateTimeline(scope, workspace.role, params.candidateId),
  }),
});
