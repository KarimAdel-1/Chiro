import { AddNoteInput } from "@ii/validation";
import { z } from "zod";
import { created, withApi } from "@/server/api/with-api";
import { addApplicationNote } from "@/server/services/applications";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), applicationId: z.uuid() });

/** Anyone who can see the application may add a note (Req 11.2). */
export const POST = withApi({
  permission: "candidates.read",
  params,
  body: AddNoteInput,
  handler: async ({ scope, workspace, params, body }) =>
    created({ note: await addApplicationNote(scope, workspace.role, params.applicationId, body) }),
});
