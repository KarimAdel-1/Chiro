import { and, asc, desc, eq, inArray, max } from "drizzle-orm";
import type { AnchorLevel } from "@ii/shared";
import type { Scope } from "../context";
import { pgErrorCode } from "../pg-errors";
import {
  rubricCompetencies,
  rubricVersions,
  type CompetencySource,
  type RubricCompetency,
  type RubricVersion,
} from "../schema";

const vw = (scope: Scope) => eq(rubricVersions.workspaceId, scope.ctx.workspaceId);
const cw = (scope: Scope) => eq(rubricCompetencies.workspaceId, scope.ctx.workspaceId);

/** True when the rubric lock trigger refused a change (SQLSTATE KV001, migration 0006). */
export function isRubricLocked(err: unknown): boolean {
  return pgErrorCode(err) === "KV001";
}

export type CompetencyFields = {
  name: string;
  description: string;
  indicators: string[];
  anchors: Record<AnchorLevel, string>;
  defaultWeight: number;
  sources?: CompetencySource[];
};

export async function listRubricVersions(scope: Scope, roleId: string): Promise<RubricVersion[]> {
  return scope.tx
    .select()
    .from(rubricVersions)
    .where(and(vw(scope), eq(rubricVersions.jobRoleId, roleId)))
    .orderBy(desc(rubricVersions.version));
}

export async function getRubricVersion(
  scope: Scope,
  roleId: string,
  versionId: string,
): Promise<RubricVersion | null> {
  const [row] = await scope.tx
    .select()
    .from(rubricVersions)
    .where(and(vw(scope), eq(rubricVersions.jobRoleId, roleId), eq(rubricVersions.id, versionId)));
  return row ?? null;
}

/** Lock the role's versions for the rest of the transaction (serialises version numbering). */
export async function lockRubricVersions(scope: Scope, roleId: string): Promise<void> {
  await scope.tx
    .select({ id: rubricVersions.id })
    .from(rubricVersions)
    .where(and(vw(scope), eq(rubricVersions.jobRoleId, roleId)))
    .for("update");
}

export async function insertRubricVersion(
  scope: Scope,
  input: { roleId: string; createdBy: string; origin: "manual" | "ai" | "copy" },
): Promise<RubricVersion> {
  const [last] = await scope.tx
    .select({ v: max(rubricVersions.version) })
    .from(rubricVersions)
    .where(and(vw(scope), eq(rubricVersions.jobRoleId, input.roleId)));
  const [row] = await scope.tx
    .insert(rubricVersions)
    .values({
      workspaceId: scope.ctx.workspaceId,
      jobRoleId: input.roleId,
      version: (last?.v ?? 0) + 1,
      createdBy: input.createdBy,
      origin: input.origin,
    })
    .returning();
  if (!row) throw new Error("insert rubric version returned no row");
  return row;
}

export async function listCompetencies(
  scope: Scope,
  versionIds: string[],
): Promise<RubricCompetency[]> {
  if (versionIds.length === 0) return [];
  return scope.tx
    .select()
    .from(rubricCompetencies)
    .where(and(cw(scope), inArray(rubricCompetencies.rubricVersionId, versionIds)))
    .orderBy(asc(rubricCompetencies.rubricVersionId), asc(rubricCompetencies.position));
}

/** Replace a version's competencies. The lock trigger rejects this for locked versions. */
export async function replaceCompetencies(
  scope: Scope,
  versionId: string,
  items: CompetencyFields[],
): Promise<RubricCompetency[]> {
  await scope.tx
    .delete(rubricCompetencies)
    .where(and(cw(scope), eq(rubricCompetencies.rubricVersionId, versionId)));
  if (items.length > 0) {
    await scope.tx.insert(rubricCompetencies).values(
      items.map((c, position) => ({
        workspaceId: scope.ctx.workspaceId,
        rubricVersionId: versionId,
        position,
        name: c.name,
        description: c.description,
        indicators: c.indicators,
        anchors: c.anchors,
        defaultWeight: c.defaultWeight,
        sources: c.sources ?? [],
      })),
    );
  }
  return listCompetencies(scope, [versionId]);
}

export async function updateRubricVersion(
  scope: Scope,
  versionId: string,
  input: { status?: "draft" | "published"; publishedAt?: Date; lockedAt?: Date },
): Promise<RubricVersion | null> {
  const [row] = await scope.tx
    .update(rubricVersions)
    .set({ ...input, updatedAt: new Date() })
    .where(and(vw(scope), eq(rubricVersions.id, versionId)))
    .returning();
  return row ?? null;
}

/** The latest version of each role's rubric (roles without a rubric are absent). */
export async function latestRubricVersions(
  scope: Scope,
  roleIds: string[],
): Promise<Map<string, RubricVersion>> {
  if (roleIds.length === 0) return new Map();
  const versions = await scope.tx
    .select()
    .from(rubricVersions)
    .where(and(vw(scope), inArray(rubricVersions.jobRoleId, roleIds)));
  const latest = new Map<string, RubricVersion>();
  for (const r of versions) {
    const cur = latest.get(r.jobRoleId);
    if (!cur || r.version > cur.version) latest.set(r.jobRoleId, r);
  }
  return latest;
}

/** Competency counts of each role's latest version (Roles screen cards, Req 4.5). */
export async function latestCompetencyCounts(
  scope: Scope,
  roleIds: string[],
): Promise<Map<string, number>> {
  const latest = await latestRubricVersions(scope, roleIds);
  const comps = await listCompetencies(
    scope,
    [...latest.values()].map((l) => l.id),
  );
  const perVersion = new Map<string, number>();
  for (const c of comps)
    perVersion.set(c.rubricVersionId, (perVersion.get(c.rubricVersionId) ?? 0) + 1);
  return new Map([...latest.entries()].map(([roleId, l]) => [roleId, perVersion.get(l.id) ?? 0]));
}
