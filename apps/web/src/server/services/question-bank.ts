import "server-only";
import {
  deleteKbChunk,
  getCurrentPolicy,
  getQuestionBankDocument,
  insertKbChunk,
  insertKbDocument,
  listKbChunks,
  listQuestionBankAnswers,
  QUESTION_BANK_SOURCE,
  recordAudit,
  saveQuestionBankAnswer,
  setKbDocumentStatus,
  updateKbChunkText,
  type Scope,
} from "@ii/database";
import { canEditPolicy, errors, type Role } from "@ii/shared";
import type { QuestionBankQuestionInput } from "@ii/validation";

/**
 * The workspace question bank (spec 03 task 3.3, FR-1503): questions written by the team, each
 * with the key points a good answer includes. The answer evaluator uses them when an interview
 * question matches (D3). Read by every member; edited by policy editors (D6).
 */

export type QuestionBankView = {
  canEdit: boolean;
  questions: { id: string; text: string; keyPoints: string[]; version: number }[];
};

async function editable(scope: Scope, role: Role): Promise<boolean> {
  const workspace = await getCurrentPolicy(scope, null);
  return canEditPolicy(role, workspace?.recruitersCanEdit ?? false);
}

export async function getQuestionBank(scope: Scope, role: Role): Promise<QuestionBankView> {
  const doc = await getQuestionBankDocument(scope);
  const canEdit = await editable(scope, role);
  if (!doc) return { canEdit, questions: [] };
  const [chunks, answers] = await Promise.all([
    listKbChunks(scope, doc.id),
    listQuestionBankAnswers(scope, doc.id),
  ]);
  const byChunk = new Map(answers.map((a) => [a.chunkRef, a]));
  return {
    canEdit,
    questions: chunks.map((c) => ({
      id: c.id,
      text: c.text,
      keyPoints: byChunk.get(c.id)?.keyPoints ?? [],
      version: byChunk.get(c.id)?.version ?? 0,
    })),
  };
}

async function requireEditor(scope: Scope, role: Role) {
  if (!(await editable(scope, role))) throw errors.forbidden();
}

/** Key points are versioned; an empty list is stored as "none" by not saving a version. */
async function saveKeyPoints(scope: Scope, documentId: string, chunkId: string, points: string[]) {
  if (!points.length) return;
  await saveQuestionBankAnswer(scope, {
    kbDocumentId: documentId,
    chunkRef: chunkId,
    keyPoints: points,
    createdBy: scope.ctx.userId,
  });
}

export async function addQuestion(scope: Scope, role: Role, body: QuestionBankQuestionInput) {
  await requireEditor(scope, role);
  let doc = await getQuestionBankDocument(scope);
  if (!doc) {
    doc = await insertKbDocument(scope, {
      kind: "question_bank",
      title: "Question bank",
      sourceRef: QUESTION_BANK_SOURCE,
      contentHash: "manual",
    });
    await setKbDocumentStatus(scope, doc.id, "ready");
  }
  const chunk = await insertKbChunk(scope, doc.id, body.text);
  await saveKeyPoints(scope, doc.id, chunk.id, body.keyPoints);
  await recordAudit(scope, {
    action: "question_bank.question_added",
    resourceType: "kb_document",
    resourceId: doc.id,
    metadata: { questionId: chunk.id, points: body.keyPoints.length },
  });
  return getQuestionBank(scope, role);
}

export async function updateQuestion(
  scope: Scope,
  role: Role,
  questionId: string,
  body: QuestionBankQuestionInput,
) {
  await requireEditor(scope, role);
  const doc = await getQuestionBankDocument(scope);
  const row = doc ? await updateKbChunkText(scope, doc.id, questionId, body.text) : null;
  if (!doc || !row) throw errors.notFound("Question");
  const current = (await listQuestionBankAnswers(scope, doc.id)).find(
    (a) => a.chunkRef === questionId,
  );
  const same =
    current &&
    current.keyPoints.length === body.keyPoints.length &&
    current.keyPoints.every((p, i) => p === body.keyPoints[i]);
  if (!same) await saveKeyPoints(scope, doc.id, questionId, body.keyPoints);
  await recordAudit(scope, {
    action: "question_bank.question_updated",
    resourceType: "kb_document",
    resourceId: doc.id,
    metadata: { questionId, points: body.keyPoints.length },
  });
  return getQuestionBank(scope, role);
}

export async function deleteQuestion(scope: Scope, role: Role, questionId: string) {
  await requireEditor(scope, role);
  const doc = await getQuestionBankDocument(scope);
  if (!doc || !(await deleteKbChunk(scope, doc.id, questionId))) throw errors.notFound("Question");
  await recordAudit(scope, {
    action: "question_bank.question_deleted",
    resourceType: "kb_document",
    resourceId: doc.id,
    metadata: { questionId },
  });
  return getQuestionBank(scope, role);
}
