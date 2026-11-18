import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { getApplicationScore } from "@/server/services/assessments";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), applicationId: z.uuid() });

/** The confirmed score of an application (D9). Never the draft score. */
export const GET = withApi({
  permission: "candidates.read",
  params,
  handler: async ({ scope, workspace, params }) =>
    getApplicationScore(scope, workspace.role, params.applicationId),
});
