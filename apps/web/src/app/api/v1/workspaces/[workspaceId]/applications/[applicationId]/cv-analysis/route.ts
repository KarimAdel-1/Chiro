import { z } from "zod";
import { json, withApi } from "@/server/api/with-api";
import { getCvAnalysis, requestCvAnalysis } from "@/server/services/plans";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), applicationId: z.uuid() });

/** CV coverage of the latest plan or analysis (Req 11.1); `{ visible: false }` per D3. */
export const GET = withApi({
  permission: "interviews.read",
  params,
  handler: async ({ scope, workspace, params }) =>
    getCvAnalysis(scope, workspace.role, params.applicationId),
});

/** "Analyse CV against this role" (Req 11.2): start the coverage-only workflow. No body. */
export const POST = withApi({
  permission: "interviews.manage",
  params,
  handler: async ({ scope, workspace, params, requestId }) => {
    const res = await requestCvAnalysis(scope, workspace.role, params.applicationId, requestId);
    return json(
      { prepStatus: res.prepStatus, runId: res.runId },
      { status: res.created ? 202 : 200 },
    );
  },
});
