import { z } from "zod";
import { ApproveReport } from "@ii/validation";
import { withApi } from "@/server/api/with-api";
import { approveAssessmentReport } from "@/server/services/assessments";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), assessmentId: z.uuid() });

/** Approve the report (Req 7.4): every rating confirmed first; the version is then frozen. */
export const POST = withApi({
  permission: "assessments.review",
  params,
  body: ApproveReport,
  handler: async ({ scope, workspace, params, body }) =>
    approveAssessmentReport(scope, workspace.role, params.assessmentId, body),
});
