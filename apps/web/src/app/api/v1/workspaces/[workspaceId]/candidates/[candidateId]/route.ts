import { UpdateCandidateInput } from "@ii/validation";
import { z } from "zod";
import { noContent, withApi } from "@/server/api/with-api";
import {
  getCandidateDetail,
  removeCandidate,
  updateCandidateDetails,
} from "@/server/services/candidates";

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

/** Rows go in this transaction, with a worker job that deletes the stored files (Req 6.4). */
export const DELETE = withApi({
  permission: "candidates.manage",
  params,
  handler: async ({ scope, workspace, params }) => {
    await removeCandidate(scope, workspace.role, params.candidateId);
    return noContent();
  },
});
