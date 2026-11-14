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
  getRole,
  latestWorkflowRunFor,
  listRequirements,
  type CompetencySource,
  type RubricCompetency,
  type RubricVersion,
  type Scope,
  type WorkflowRun,
} from "@ii/database";
import { errors, type Role } from "@ii/shared";
import type { CompetencyInput, SaveRubricInput } from "@ii/validation";
import type {
  AiDraftView,
  CompetencySourceView,
  CompetencyView,
  RubricVersionView,
  RubricView,
} from "@/lib/views/roles";
import { aiEnabled, getWorkflowStarter, mapAiStartError } from "../ai";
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

type RoleSources = { requirements: Map<string, string>; description: string };

function toSourceViews(c: RubricCompetency, role: RoleSources): CompetencySourceView[] {
  return c.sources.flatMap((s): CompetencySourceView[] => {
    if (s.kind === "requirement") {
      const text = role.requirements.get(s.requirementId);
      return text ? [{ kind: "requirement", requirementId: s.requirementId, text }] : [];
    }
    // A span that no longer fits an edited description isn't shown.
    if (s.charEnd > role.description.length) return [];
    return [
      {
        kind: "job_description",
        charStart: s.charStart,
        charEnd: s.charEnd,
        text: role.description.slice(s.charStart, s.charEnd),
      },
    ];
  });
}

function toCompetencyView(c: RubricCompetency, role: RoleSources): CompetencyView {
  return {
    id: c.id,
    name: c.name,
    description: c.description,
    indicators: c.indicators,
    anchors: c.anchors,
    defaultWeight: c.defaultWeight,
    sources: toSourceViews(c, role),
  };
}

function toDraftView(run: WorkflowRun): AiDraftView {
  return {
    runId: run.id,
    status: run.status,
    errorCode: run.errorCode,
    createdAt: run.createdAt.toISOString(),
  };
}

async function roleSources(scope: Scope, roleId: string): Promise<RoleSources> {
  // One transaction client: queries run one after another (pg@9 rejects overlapping ones).
  const role = await getRole(scope, roleId);
  const requirements = await listRequirements(scope, roleId);
  return {
    requirements: new Map(requirements.map((r) => [r.id, r.text])),
    description: role?.description ?? "",
  };
}

/** Keep only sources that still point at this role (Req 5.3). */
function keepValidSources(
  sources: CompetencyInput["sources"],
  role: RoleSources,
): CompetencySource[] {
  return sources.filter((s) =>
    s.kind === "requirement"
      ? role.requirements.has(s.requirementId)
      : s.charEnd <= role.description.length,
  );
}

async function rubricView(scope: Scope, roleId: string): Promise<RubricView> {
  const versions = await listRubricVersions(scope, roleId);
  const latest = versions[0];
  const run = await latestWorkflowRunFor(scope, "rubric.draft", "roleId", roleId);
  // Shown while it runs, and after a failure until a newer version exists.
  const aiDraft =
    run &&
    (run.status === "queued" ||
      run.status === "running" ||
      (run.status === "failed" && (!latest || run.createdAt > latest.createdAt)))
      ? toDraftView(run)
      : null;
  if (!latest) return { latest: null, versions: [], aiDraft };
  const competencies = await listCompetencies(scope, [latest.id]);
  const sources = await roleSources(scope, roleId);
  return {
    latest: {
      ...toVersionView(latest),
      competencies: competencies.map((c) => toCompetencyView(c, sources)),
    },
    versions: versions.map(toVersionView),
    aiDraft,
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
  const sources = await roleSources(scope, roleId);
  await mapLock(() =>
    replaceCompetencies(
      scope,
      versionId,
      input.competencies.map((c) => ({ ...c, sources: keepValidSources(c.sources, sources) })),
    ),
  );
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

/**
 * "Draft with AI" (Req 5.1–5.5): start the `rubric.draft` workflow. The worker drafts, checks
 * sources and safety, and stores a new draft version labelled AI; it never publishes or locks.
 * Refused while a person's draft is open, while another AI draft runs for the role, without
 * content to draft from, or over the workspace's AI budget.
 */
export async function draftRubricWithAi(
  scope: Scope,
  role: Role,
  roleId: string,
  requestId: string,
): Promise<{ aiDraft: AiDraftView; created: boolean }> {
  const userId = scope.ctx.userId;
  if (!userId) throw errors.unauthenticated();
  // Visibility first, so a role in another workspace reads as 404 whether or not AI is on.
  const { row } = await requireVisibleRole(scope, role, roleId);
  if (!aiEnabled()) throw errors.aiNotConfigured();
  const [latest] = await listRubricVersions(scope, roleId);
  if (latest && latest.status === "draft" && !latest.lockedAt) {
    throw errors.conflict("This role already has a draft rubric. Edit or publish it first.");
  }
  if (!row.description.trim() && (await listRequirements(scope, roleId)).length === 0) {
    throw errors.validation({
      in: "body",
      issues: [{ path: "role", message: "Add a job description or requirements to draft from" }],
    });
  }
  const running = await latestWorkflowRunFor(scope, "rubric.draft", "roleId", roleId);
  if (running && (running.status === "queued" || running.status === "running")) {
    return { aiDraft: toDraftView(running), created: false };
  }
  let started: { run: WorkflowRun; created: boolean };
  try {
    started = await getWorkflowStarter().start(
      { workspaceId: scope.ctx.workspaceId, userId },
      "rubric.draft",
      { roleId },
      { idempotencyKey: `rubric.draft:${roleId}:${requestId}` },
    );
  } catch (err) {
    mapAiStartError(err);
  }
  if (started.created) {
    await recordAudit(scope, {
      action: "rubric.ai_draft_requested",
      resourceType: "job_role",
      resourceId: roleId,
      metadata: { workflowRunId: started.run.id },
    });
  }
  return { aiDraft: toDraftView(started.run), created: started.created };
}
