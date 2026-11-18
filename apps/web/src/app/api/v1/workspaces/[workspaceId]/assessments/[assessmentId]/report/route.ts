import { z } from "zod";
import { EditReport } from "@ii/validation";
import { withApi } from "@/server/api/with-api";
import { editAssessmentReport } from "@/server/services/assessments";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), assessmentId: z.uuid() });

/** Edit the report (D12); editing an approved one starts the next version. */
export const PUT = withApi({
  permission: "assessments.review",
  params,
  body: EditReport,
  handler: async ({ scope, workspace, params, body }) =>
    editAssessmentReport(scope, workspace.role, params.assessmentId, body),
});
