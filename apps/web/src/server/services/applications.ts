import "server-only";
import {
  firstActiveStage,
  getApplication,
  getCandidate,
  getRole,
  insertApplication,
  insertInitialStageChange,
  insertNote,
  isUniqueViolation,
  latestProfile,
  recordAudit,
  type Application,
  type Scope,
} from "@ii/database";
import { errors, type Role } from "@ii/shared";
import type { AddNoteInput, CreateApplicationInput } from "@ii/validation";
import { aiEnabled, getWorkflowStarter } from "../ai";
import { visibleRoleIds } from "./visibility";

/**
 * Create an application in the workspace's first active stage (Req 9.1–9.2), with its first
 * history row and an audit event. The caller has already checked that both records exist.
 */
export async function startApplication(
  scope: Scope,
  input: { candidateId: string; roleId: string },
): Promise<Application> {
  const userId = scope.ctx.userId;
  if (!userId) throw errors.unauthenticated();
  const stage = await firstActiveStage(scope);
  if (!stage) throw errors.conflict("Add an active pipeline stage first.");
  let row: Application;
  try {
    row = await insertApplication(scope, { ...input, stageId: stage.id, createdBy: userId });
  } catch (err) {
    if (isUniqueViolation(err)) throw errors.duplicateApplication();
    throw err;
  }
  await insertInitialStageChange(scope, { applicationId: row.id, toStageId: stage.id, by: userId });
  await recordAudit(scope, {
    action: "application.created",
    resourceType: "application",
    resourceId: row.id,
    metadata: { candidateId: input.candidateId, roleId: input.roleId, stageId: stage.id },
  });
  // A candidate whose CV is already parsed: compare it with this job's requirements now, with
  // no click (the owner, 29 Nov 2026). A CV uploaded later starts it after its parse (worker).
  if (aiEnabled() && (await latestProfile(scope, input.candidateId))) {
    try {
      await getWorkflowStarter().start(
        { workspaceId: scope.ctx.workspaceId, userId },
        "interview.cv_analysis",
        { applicationId: row.id },
        { idempotencyKey: `interview.cv_analysis:${row.id}:auto:apply` },
      );
    } catch {
      // Never blocks adding the candidate; the profile still offers "Analyse again".
    }
  }
  return row;
}

export async function createApplication(
  scope: Scope,
  role: Role,
  input: CreateApplicationInput,
): Promise<{ id: string; stageId: string }> {
  const visible = await visibleRoleIds(scope, role);
  if (!(await getCandidate(scope, input.candidateId, visible))) {
    throw errors.notFound("Candidate");
  }
  if (!(await getRole(scope, input.roleId, visible))) throw errors.notFound("Role");
  const row = await startApplication(scope, input);
  return { id: row.id, stageId: row.stageId };
}

/** Load an application on a role the caller may see, or throw NOT_FOUND. */
export async function requireVisibleApplication(
  scope: Scope,
  role: Role,
  applicationId: string,
  opts: { forUpdate?: boolean } = {},
): Promise<Application> {
  const visible = await visibleRoleIds(scope, role);
  const row = await getApplication(scope, applicationId, visible, opts);
  if (!row) throw errors.notFound("Application");
  return row;
}

/** Notes on an application (Req 11.2): anyone who can see it may add one. */
export async function addApplicationNote(
  scope: Scope,
  role: Role,
  applicationId: string,
  input: AddNoteInput,
): Promise<{ id: string; createdAt: string }> {
  const userId = scope.ctx.userId;
  if (!userId) throw errors.unauthenticated();
  await requireVisibleApplication(scope, role, applicationId);
  const note = await insertNote(scope, { applicationId, authorId: userId, body: input.body });
  await recordAudit(scope, {
    action: "application.note_added",
    resourceType: "application",
    resourceId: applicationId,
    metadata: { noteId: note.id },
  });
  return { id: note.id, createdAt: note.createdAt.toISOString() };
}
