import { z } from "zod";
import { OverrideVerdict } from "@ii/validation";
import { withApi } from "@/server/api/with-api";
import { overrideAnswerVerdict } from "@/server/services/assessments";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), assessmentId: z.uuid(), answerId: z.uuid() });

/** Accept or override an answer verdict (Req 2.4); stored next to the AI's, audited. */
export const PATCH = withApi({
  permission: "assessments.review",
  params,
  body: OverrideVerdict,
  handler: async ({ scope, workspace, params, body }) =>
    overrideAnswerVerdict(scope, workspace.role, params.assessmentId, params.answerId, body),
});
