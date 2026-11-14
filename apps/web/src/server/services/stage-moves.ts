import "server-only";
import { getStage, moveApplicationStage, recordAudit, type Scope } from "@ii/database";
import { errors, type Role } from "@ii/shared";
import type { MoveStageInput } from "@ii/validation";
import { requireVisibleApplication } from "./applications";

/**
 * Move an application to another pipeline stage (Req 10.2–10.4).
 *
 * Stage changes are human-only (spec.md non-negotiables, Req 10.3): this service is imported
 * ONLY by the HTTP route `applications/[applicationId]/stage`, and no job, workflow or agent may
 * call it or `moveApplicationStage`, and nothing else may write `applications.stage_id`.
 * `apps/web/test/candidates.int.test.ts` ("reachable only from its HTTP route") enforces that.
 *
 * The application row is locked, then the application, the stage-change row and the audit
 * event are written in the request's single transaction.
 */
export async function moveStage(
  scope: Scope,
  role: Role,
  applicationId: string,
  input: MoveStageInput,
): Promise<{ applicationId: string; stageId: string; changedAt: string }> {
  const userId = scope.ctx.userId;
  if (!userId) throw errors.unauthenticated();
  const application = await requireVisibleApplication(scope, role, applicationId, {
    forUpdate: true,
  });
  // Locked: replaceStages locks a stage before archiving it, so the two serialise (no move into
  // a stage that is being archived).
  const target = await getStage(scope, input.toStageId, { forUpdate: true });
  if (!target || target.archivedAt) throw errors.notFound("Stage");
  if (target.id === application.stageId) throw errors.stageUnchanged();

  const change = await moveApplicationStage(scope, {
    applicationId,
    fromStageId: application.stageId,
    toStageId: target.id,
    by: userId,
    note: input.note ?? null,
  });
  await recordAudit(scope, {
    action: "application.stage_changed",
    resourceType: "application",
    resourceId: applicationId,
    metadata: {
      fromStageId: application.stageId,
      toStageId: target.id,
      stageChangeId: change.id,
      withNote: Boolean(input.note),
    },
  });
  return { applicationId, stageId: target.id, changedAt: change.createdAt.toISOString() };
}
