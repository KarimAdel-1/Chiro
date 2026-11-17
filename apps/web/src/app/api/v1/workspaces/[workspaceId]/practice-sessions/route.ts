import { StartPracticeBody } from "@ii/validation";
import { created, withApi, workspaceParams } from "@/server/api/with-api";
import { startPractice } from "@/server/services/practice";

export const dynamic = "force-dynamic";

/** Start a practice interview (spec 06 Req 30, 34): role, persona and weak spots only. */
export const POST = withApi({
  permission: "practice.run",
  params: workspaceParams,
  body: StartPracticeBody,
  handler: async ({ scope, workspace, body }) => {
    const session = await startPractice(scope, workspace.role, body);
    return created({ session: { id: session.id } });
  },
});
