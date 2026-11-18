import { QuestionBankAnswerInput } from "@ii/validation";
import { z } from "zod";
import { withApi, workspaceParams } from "@/server/api/with-api";
import { listBankAnswers, saveBankAnswer } from "@/server/services/policies";

export const dynamic = "force-dynamic";

/** Expected key points for question-bank entries (FR-1503), current versions. */
export const GET = withApi({
  permission: "workspace.read",
  params: workspaceParams,
  query: z.object({ kbDocumentId: z.uuid().optional() }),
  handler: async ({ scope, query }) => ({
    answers: await listBankAnswers(scope, query.kbDocumentId),
  }),
});

/** Save key points as a new version: policy editors only (D6, checked in the service). */
export const PUT = withApi({
  permission: "workspace.read",
  params: workspaceParams,
  body: QuestionBankAnswerInput,
  handler: async ({ scope, workspace, body }) => ({
    answer: await saveBankAnswer(scope, workspace.role, body),
  }),
});
