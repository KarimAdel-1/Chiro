import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { documentViewUrl } from "@/server/services/documents";
import { getStorage } from "@/server/storage";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), candidateId: z.uuid(), documentId: z.uuid() });

/** A 5-minute signed link to the original CV; each request is audited (Req 7.4). */
export const GET = withApi({
  permission: "candidates.read",
  params,
  handler: async ({ scope, workspace, params }) =>
    documentViewUrl(scope, workspace.role, getStorage(), params),
});
