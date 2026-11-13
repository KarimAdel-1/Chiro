import "server-only";
import {
  insertRubricVersion,
  isRubricLocked,
  isUniqueViolation,
  listCompetencies,
  listRubricVersions,
  lockRubricVersions,
  recordAudit,
  replaceCompetencies,
  updateRubricVersion,
  type RubricCompetency,
  type RubricVersion,
  type Scope,
} from "@ii/database";
import { errors, type Role } from "@ii/shared";
import type { SaveRubricInput } from "@ii/validation";
import type { CompetencyView, RubricVersionView, RubricView } from "@/lib/views/roles";
import { requireVisibleRole } from "./roles";

/**
 * Versioned rubrics (Req 4). Only the latest version can change, and only while it is an
 * unlocked draft. Locked versions are also protected by a database trigger (SQLSTATE KV001),
 * which this service maps to RUBRIC_LOCKED.
 */

function toVersionView(v: RubricVersion): RubricVersionView {
  return {
    id: v.id,
    version: v.version,
    status: v.status,
    origin: v.origin,
    locked: v.lockedAt !== null,
    createdAt: v.createdAt.toISOString(),
    createdBy: v.createdBy,
    publishedAt: v.publishedAt?.toISOString() ?? null,
  };
}

function toCompetencyView(c: RubricCompetency): CompetencyView {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    indicators: c.indicators,
    anchors: c.anchors,
    defaultWeight: c.defaultWeight,
  };
}

async function rubricView(scope: Scope, roleId: string): Promise<RubricView> {
  const versions = await listRubricVersions(scope, roleId);
  const latest = versions[0];
  if (!latest) return { latest: null, versions: [] };
  const competencies = await listCompetencies(scope, [latest.id]);
  return {
    latest: { ...toVersionView(latest), competencies: competencies.map(toCompetencyView) },
    versions: versions.map(toVersionView),
  };
}

export async function getRubric(scope: Scope, role: Role, roleId: string): Promise<RubricView> {
  await requireVisibleRole(scope, role, roleId);
  return rubricView(scope, roleId);
}

/** The target must be the role's latest version and an unlocked draft. */
async function editableVersion(scope: Scope, roleId: string, versionId: string) {
  await lockRubricVersions(scope, roleId);
  const versions = await listRubricVersions(scope, roleId);
  const target = versions.find((v) => v.id === versionId);
  if (!target) throw errors.notFound("Rubric version");
  if (target.lockedAt) throw errors.rubricLocked();
  if (target.id !== versions[0]?.id) {
    throw errors.conflict("Only the latest rubric version can change.");
  }
  if (target.status !== "draft") {
    throw errors.conflict("This version is published. Create a new version to make changes.");
  }
  return target;
}

async function mapLock<T>(fn: () => Promise<T>): Promise<T> {
  try {
    return await fn();
  } catch (err) {
    if (isRubricLocked(err)) throw errors.rubricLocked();
    throw err;
  }
}

export async function saveRubricDraft(
  scope: Scope,
  role: Role,
  roleId: string,
  versionId: string,
  input: SaveRubricInput,
): Promise<RubricView> {
  await requireVisibleRole(scope, role, roleId);
  await editableVersion(scope, roleId, versionId);
  await mapLock(() => replaceCompetencies(scope, versionId, input.competencies));
  await recordAudit(scope, {
    action: "rubric.draft_saved",
    resourceType: "rubric_version",
    resourceId: versionId,
    metadata: { roleId, competencies: input.competencies.length },
  });
  return rubricView(scope, roleId);
}

/**
 * Start a new draft (Req 4.3): copied from the latest version, or empty for a role without a
 * rubric. Refused while the latest version is still an unlocked draft (edit that one instead).
 */
export async function createRubricVersion(
  scope: Scope,
  role: Role,
  roleId: string,
): Promise<RubricView> {
  const userId = scope.ctx.userId;
  if (!userId) throw errors.unauthenticated();
  await requireVisibleRole(scope, role, roleId);
  await lockRubricVersions(scope, roleId);
  const [latest] = await listRubricVersions(scope, roleId);
  if (latest && latest.status === "draft" && !latest.lockedAt) {
    throw errors.conflict("This role already has a draft rubric. Edit or publish it first.");
  }
  let created: RubricVersion;
  try {
    created = await insertRubricVersion(scope, {
      roleId,
      createdBy: userId,
      origin: latest ? "copy" : "manual",
    });
  } catch (err) {
    // Two first versions created at once: the row lock above had no rows to lock yet.
    if (isUniqueViolation(err, "rubric_versions_role_version")) {
      throw errors.conflict("Someone else just created a rubric version. Reload and try again.");
    }
    throw err;
  }
  if (latest) {
    const source = await listCompetencies(scope, [latest.id]);
    await replaceCompetencies(
      scope,
      created.id,
      source.map((c) => ({
        name: c.name,
        description: c.description,
        indicators: c.indicators,
        anchors: c.anchors,
        defaultWeight: c.defaultWeight,
        sources: c.sources,
      })),
    );
  }
  await recordAudit(scope, {
    action: "rubric.version_created",
    resourceType: "rubric_version",
    resourceId: created.id,
    metadata: { roleId, version: created.version, copiedFrom: latest?.id ?? null },
  });
  return rubricView(scope, roleId);
}

export async function publishRubricVersion(
  scope: Scope,
  role: Role,
  roleId: string,
  versionId: string,
): Promise<RubricView> {
  await requireVisibleRole(scope, role, roleId);
  const target = await editableVersion(scope, roleId, versionId);
  const competencies = await listCompetencies(scope, [target.id]);
  if (competencies.length === 0) {
    throw errors.validation({
      in: "body",
      issues: [{ path: "competencies", message: "Add at least one competency before publishing" }],
    });
  }
  await mapLock(() =>
    updateRubricVersion(scope, versionId, { status: "published", publishedAt: new Date() }),
  );
  await recordAudit(scope, {
    action: "rubric.published",
    resourceType: "rubric_version",
    resourceId: versionId,
    metadata: { roleId, version: target.version, competencies: competencies.length },
  });
  return rubricView(scope, roleId);
}
