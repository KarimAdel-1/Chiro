import { QuestionBankQuestionInput } from "@ii/validation";
import { withApi, workspaceParams } from "@/server/api/with-api";
import { addQuestion, getQuestionBank } from "@/server/services/question-bank";

export const dynamic = "force-dynamic";

/** The workspace question bank (spec 03 task 3.3): questions and their expected key points. */
export const GET = withApi({
  permission: "workspace.read",
  params: workspaceParams,
  handler: async ({ scope, workspace }) => ({ bank: await getQuestionBank(scope, workspace.role) }),
});

/** Add a question: policy editors only (D6, checked in the service). */
export const POST = withApi({
  permission: "workspace.read",
  params: workspaceParams,
  body: QuestionBankQuestionInput,
  handler: async ({ scope, workspace, body }) => ({
    bank: await addQuestion(scope, workspace.role, body),
  }),
});
