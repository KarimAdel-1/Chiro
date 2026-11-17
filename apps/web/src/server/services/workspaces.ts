import "server-only";
import { randomBytes, randomUUID } from "node:crypto";
import {
  getWorkspace,
  insertDefaultRoundTypes,
  insertDefaultCaptureSettings,
  insertDefaultStages,
  insertMembership,
  insertWorkspace,
  isUniqueViolation,
  recordAudit,
  renameWorkspace,
  withWorkspace,
  type Database,
  type Scope,
  type Workspace,
} from "@ii/database";
import { errors, type CurrentUser, type Role } from "@ii/shared";
import { slugify } from "@ii/validation";

export type WorkspaceView = {
  id: string;
  name: string;
  slug: string;
  plan: string;
  role: Role;
  createdAt: string;
};

export function toWorkspaceView(w: Workspace, role: Role): WorkspaceView {
  return {
    id: w.id,
    name: w.name,
    slug: w.slug,
    plan: w.plan,
    role,
    createdAt: w.createdAt.toISOString(),
  };
}

const SLUG_ATTEMPTS = 5;

/**
 * Create a workspace with the caller as its first owner (Req 5.1). Workspace, owner membership
 * and audit event are written in one transaction. Slug collisions retry with a random suffix.
 */
export async function createWorkspace(
  db: Database,
  user: CurrentUser,
  input: { name: string },
): Promise<WorkspaceView> {
  const base = slugify(input.name);
  for (let attempt = 0; attempt < SLUG_ATTEMPTS; attempt++) {
    const slug = attempt === 0 ? base : `${base.slice(0, 33)}-${randomBytes(3).toString("hex")}`;
    try {
      return await withWorkspace(
        db,
        { workspaceId: randomUUID(), userId: user.id },
        async (scope) => {
          const workspace = await insertWorkspace(scope, { name: input.name, slug });
          await insertMembership(scope, { userId: user.id, role: "owner" });
          await insertDefaultStages(scope); // spec 04 Req 10.1
          await insertDefaultRoundTypes(scope); // spec 05 D1
          await insertDefaultCaptureSettings(scope); // spec 06 Req 4.7
          await recordAudit(scope, {
            action: "workspace.created",
            resourceType: "workspace",
            resourceId: workspace.id,
          });
          return toWorkspaceView(workspace, "owner");
        },
      );
    } catch (err) {
      if (isUniqueViolation(err, "workspaces_slug_unique")) continue;
      throw err;
    }
  }
  throw errors.conflict("Couldn't find a free web address for this workspace. Try another name.");
}

export async function readWorkspace(scope: Scope, role: Role): Promise<WorkspaceView> {
  const workspace = await getWorkspace(scope);
  if (!workspace) throw errors.notFound("Workspace");
  return toWorkspaceView(workspace, role);
}

/** Rename (Req 5.3). The slug is stable, so existing links keep working. */
export async function renameWorkspaceAudited(
  scope: Scope,
  role: Role,
  name: string,
): Promise<WorkspaceView> {
  const before = await getWorkspace(scope);
  if (!before) throw errors.notFound("Workspace");
  const after = await renameWorkspace(scope, name);
  if (!after) throw errors.notFound("Workspace");
  if (before.name !== after.name) {
    await recordAudit(scope, {
      action: "workspace.renamed",
      resourceType: "workspace",
      resourceId: after.id,
      metadata: { from: before.name, to: after.name },
    });
  }
  return toWorkspaceView(after, role);
}
