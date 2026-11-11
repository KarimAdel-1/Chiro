import { eq } from "drizzle-orm";
import type { Scope } from "../context";
import { workspaces, type Workspace } from "../schema";

/** Insert the workspace that `scope` was created for (scope.ctx.workspaceId is the new ID). */
export async function insertWorkspace(
  scope: Scope,
  input: { name: string; slug: string },
): Promise<Workspace> {
  const [row] = await scope.tx
    .insert(workspaces)
    .values({ id: scope.ctx.workspaceId, name: input.name, slug: input.slug })
    .returning();
  if (!row) throw new Error("insert workspace returned no row");
  return row;
}

export async function getWorkspace(scope: Scope): Promise<Workspace | null> {
  const [row] = await scope.tx
    .select()
    .from(workspaces)
    .where(eq(workspaces.id, scope.ctx.workspaceId));
  return row ?? null;
}

export async function renameWorkspace(scope: Scope, name: string): Promise<Workspace | null> {
  const [row] = await scope.tx
    .update(workspaces)
    .set({ name, updatedAt: new Date() })
    .where(eq(workspaces.id, scope.ctx.workspaceId))
    .returning();
  return row ?? null;
}
