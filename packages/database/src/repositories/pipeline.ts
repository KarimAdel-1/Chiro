import { and, asc, count, eq, isNull } from "drizzle-orm";
import { DEFAULT_STAGES, type StageKind } from "@ii/shared";
import type { Scope } from "../context";
import { applications, pipelineStages, type PipelineStage } from "../schema";

const w = (scope: Scope) => eq(pipelineStages.workspaceId, scope.ctx.workspaceId);

/** Insert the default stages (new workspaces; spec 04 Req 10.1). Idempotent per key. */
export async function insertDefaultStages(scope: Scope): Promise<void> {
  await scope.tx
    .insert(pipelineStages)
    .values(
      DEFAULT_STAGES.map((s, position) => ({
        workspaceId: scope.ctx.workspaceId,
        key: s.key,
        label: s.label,
        kind: s.kind,
        position,
      })),
    )
    .onConflictDoNothing({ target: [pipelineStages.workspaceId, pipelineStages.key] });
}

/** Stages in pipeline order. Archived stages only when asked (history labels). */
export async function listStages(
  scope: Scope,
  opts: { includeArchived?: boolean } = {},
): Promise<PipelineStage[]> {
  return scope.tx
    .select()
    .from(pipelineStages)
    .where(opts.includeArchived ? w(scope) : and(w(scope), isNull(pipelineStages.archivedAt)))
    .orderBy(asc(pipelineStages.position), asc(pipelineStages.id));
}

/**
 * `forUpdate` locks the stage row for the transaction. Stage moves and stage archiving both lock
 * it, so a stage can't be archived while an application is being moved into it.
 */
export async function getStage(
  scope: Scope,
  stageId: string,
  opts: { forUpdate?: boolean } = {},
): Promise<PipelineStage | null> {
  const query = scope.tx
    .select()
    .from(pipelineStages)
    .where(and(w(scope), eq(pipelineStages.id, stageId)));
  const [row] = opts.forUpdate ? await query.for("update") : await query;
  return row ?? null;
}

/** The first active, non-archived stage: where new applications start (Req 9.2). */
export async function firstActiveStage(scope: Scope): Promise<PipelineStage | null> {
  const [row] = await scope.tx
    .select()
    .from(pipelineStages)
    .where(and(w(scope), isNull(pipelineStages.archivedAt), eq(pipelineStages.kind, "active")))
    .orderBy(asc(pipelineStages.position))
    .limit(1);
  return row ?? null;
}

export async function insertStage(
  scope: Scope,
  input: { key: string; label: string; kind: StageKind; position: number },
): Promise<PipelineStage> {
  const [row] = await scope.tx
    .insert(pipelineStages)
    .values({ workspaceId: scope.ctx.workspaceId, ...input })
    .returning();
  if (!row) throw new Error("insert stage returned no row");
  return row;
}

export async function updateStage(
  scope: Scope,
  stageId: string,
  input: { label?: string; kind?: StageKind; position?: number; archivedAt?: Date | null },
): Promise<PipelineStage | null> {
  const [row] = await scope.tx
    .update(pipelineStages)
    .set({ ...input, updatedAt: new Date() })
    .where(and(w(scope), eq(pipelineStages.id, stageId)))
    .returning();
  return row ?? null;
}

export async function countApplicationsInStage(scope: Scope, stageId: string): Promise<number> {
  const [row] = await scope.tx
    .select({ n: count() })
    .from(applications)
    .where(
      and(eq(applications.workspaceId, scope.ctx.workspaceId), eq(applications.stageId, stageId)),
    );
  return row?.n ?? 0;
}
