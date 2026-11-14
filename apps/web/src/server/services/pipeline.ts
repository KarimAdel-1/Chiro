import "server-only";
import {
  countApplicationsInStage,
  getStage,
  insertStage,
  listStages,
  recordAudit,
  updateStage,
  type PipelineStage,
  type Scope,
} from "@ii/database";
import { errors } from "@ii/shared";
import type { ReplaceStagesInput } from "@ii/validation";
import type { StageView } from "@/lib/views/roles";

export function toStageView(s: PipelineStage): StageView {
  return { id: s.id, key: s.key, label: s.label, kind: s.kind, position: s.position };
}

export async function listStagesView(scope: Scope): Promise<StageView[]> {
  return (await listStages(scope)).map(toStageView);
}

/**
 * Replace the workspace's stage list (Req 10.6): rename, reorder and add. Stages left out are
 * archived (kept for history), and only if no application is in them (`STAGE_IN_USE`).
 * Keys of existing stages never change.
 */
export async function replaceStages(scope: Scope, input: ReplaceStagesInput): Promise<StageView[]> {
  const all = await listStages(scope, { includeArchived: true });
  const current = all.filter((s) => s.archivedAt === null);
  const byId = new Map(current.map((s) => [s.id, s]));
  const keysInUse = new Set(all.map((s) => s.key));

  for (const item of input.stages) {
    if (item.id) {
      const existing = byId.get(item.id);
      if (!existing) throw errors.notFound("Stage");
      if (existing.key !== item.key) {
        throw errors.validation({
          in: "body",
          issues: [{ path: "stages", message: "A stage's key can't change" }],
        });
      }
    } else if (keysInUse.has(item.key)) {
      throw errors.conflict(`The stage key "${item.key}" is already used.`);
    }
  }

  const keptIds = new Set(input.stages.map((s) => s.id).filter(Boolean));
  const removed = current.filter((s) => !keptIds.has(s.id));
  for (const stage of removed) {
    // Lock first: a concurrent move into this stage either commits before (and is counted) or
    // waits and then finds the stage archived.
    await getStage(scope, stage.id, { forUpdate: true });
    if ((await countApplicationsInStage(scope, stage.id)) > 0) throw errors.stageInUse();
  }

  const now = new Date();
  for (const stage of removed) await updateStage(scope, stage.id, { archivedAt: now });
  let added = 0;
  for (const [position, item] of input.stages.entries()) {
    if (item.id) {
      await updateStage(scope, item.id, { label: item.label, kind: item.kind, position });
    } else {
      await insertStage(scope, { key: item.key, label: item.label, kind: item.kind, position });
      added++;
    }
  }

  await recordAudit(scope, {
    action: "pipeline.stages_updated",
    resourceType: "workspace",
    resourceId: scope.ctx.workspaceId,
    metadata: { count: input.stages.length, added, archived: removed.length },
  });
  return listStagesView(scope);
}
