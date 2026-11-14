import { ReviewProfileInput } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { reviewProfile } from "@/server/services/profiles";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), candidateId: z.uuid() });

/** Save a reviewed profile as a new version (spec 04 Req 8.8). */
export const PUT = withApi({
  permission: "candidates.manage",
  params,
  body: ReviewProfileInput,
  handler: async ({ scope, workspace, params, body }) => ({
    candidate: await reviewProfile(scope, workspace.role, params.candidateId, body),
  }),
});
