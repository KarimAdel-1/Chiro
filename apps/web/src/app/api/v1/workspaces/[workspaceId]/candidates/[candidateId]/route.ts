import { UpdateCandidateInput } from "@ii/validation";
import { z } from "zod";
import { noContent, withApi } from "@/server/api/with-api";
import {
  getCandidateDetail,
  removeCandidate,
  updateCandidateDetails,
} from "@/server/services/candidates";
import { getStorage } from "@/server/storage";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), candidateId: z.uuid() });

export const GET = withApi({
  permission: "candidates.read",
  params,
  handler: async ({ scope, workspace, params }) => ({
    candidate: await getCandidateDetail(scope, workspace.role, params.candidateId),
  }),
});

export const PATCH = withApi({
  permission: "candidates.manage",
  params,
  body: UpdateCandidateInput,
  handler: async ({ scope, workspace, params, body }) => ({
    candidate: await updateCandidateDetails(scope, workspace.role, params.candidateId, body),
  }),
});

/** Rows go in this transaction; stored files are deleted once it commits (Req 6.4). */
export const DELETE = withApi({
  permission: "candidates.manage",
  params,
  handler: async ({ scope, workspace, params, afterCommit }) => {
    await removeCandidate(scope, workspace.role, params.candidateId, (keys) =>
      afterCommit(async () => {
        const storage = getStorage();
        for (const key of keys) await storage.deleteObject({ workspaceId: workspace.id }, { key });
      }),
    );
    return noContent();
  },
});
