import { ComparisonRequest } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { getComparisonView, startComparison } from "@/server/services/comparison";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), roleId: z.uuid() });

/** The comparison grid of 2–5 applications with confirmed scores (spec 03 Req 8, D14). */
export const GET = withApi({
  permission: "candidates.read",
  params,
  query: z.object({
    apps: z
      .string()
      .transform((v) => v.split(","))
      .pipe(ComparisonRequest.shape.applicationIds),
  }),
  handler: async ({ scope, workspace, params, query }) =>
    getComparisonView(scope, workspace.role, params.roleId, query.apps),
});

/** Ask for the summary of differences (reused while the confirmed ratings stay the same). */
export const POST = withApi({
  permission: "candidates.read",
  params,
  body: ComparisonRequest,
  handler: async ({ scope, workspace, params, body }) =>
    startComparison(scope, workspace.role, params.roleId, body.applicationIds),
});
