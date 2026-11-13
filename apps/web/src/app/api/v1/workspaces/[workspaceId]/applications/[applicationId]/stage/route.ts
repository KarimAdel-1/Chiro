import { MoveStageInput } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
// The only importer of the stage-move service: stage changes are made by people (Req 10.3).
import { moveStage } from "@/server/services/stage-moves";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), applicationId: z.uuid() });

export const POST = withApi({
  permission: "pipeline.move",
  params,
  body: MoveStageInput,
  handler: async ({ scope, workspace, params, body }) => ({
    application: await moveStage(scope, workspace.role, params.applicationId, body),
  }),
});
