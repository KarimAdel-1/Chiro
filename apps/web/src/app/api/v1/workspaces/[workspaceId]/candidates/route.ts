import { CandidateListQuery, CreateCandidateInput } from "@ii/validation";
import { created, withApi, workspaceParams } from "@/server/api/with-api";
import { createCandidate, listCandidates } from "@/server/services/candidates";

export const dynamic = "force-dynamic";

export const GET = withApi({
  permission: "candidates.read",
  params: workspaceParams,
  query: CandidateListQuery,
  handler: async ({ scope, workspace, query }) => listCandidates(scope, workspace.role, query),
});

export const POST = withApi({
  permission: "candidates.manage",
  params: workspaceParams,
  body: CreateCandidateInput,
  handler: async ({ scope, workspace, body }) =>
    created({ candidate: await createCandidate(scope, workspace.role, body) }),
});
