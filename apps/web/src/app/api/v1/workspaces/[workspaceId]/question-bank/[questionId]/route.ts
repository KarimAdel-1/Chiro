import { QuestionBankQuestionInput } from "@ii/validation";
import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { deleteQuestion, updateQuestion } from "@/server/services/question-bank";

export const dynamic = "force-dynamic";

const params = z.object({ workspaceId: z.uuid(), questionId: z.uuid() });

/** Edit a question and its key points (a new key-point version when they change). */
export const PATCH = withApi({
  permission: "workspace.read",
  params,
  body: QuestionBankQuestionInput,
  handler: async ({ scope, workspace, params, body }) => ({
    bank: await updateQuestion(scope, workspace.role, params.questionId, body),
  }),
});

export const DELETE = withApi({
  permission: "workspace.read",
  params,
  handler: async ({ scope, workspace, params }) => ({
    bank: await deleteQuestion(scope, workspace.role, params.questionId),
  }),
});
