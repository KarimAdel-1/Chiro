import "server-only";
import { isInterviewLanguage } from "@ii/shared";
import {
  getRole,
  insertRole,
  latestRubricVersions,
  listCompetencies,
  listHiringManagers,
  listMembers,
  listRequirements,
  listRequirementsForRoles,
  listRoles,
  recordAudit,
  replaceRequirements,
  roleCounts,
  setHiringManagers,
  updateRole,
  type JobRole,
  type RoleVisibility,
  type Scope,
} from "@ii/database";
import { errors, type JobRoleStatus, type Role } from "@ii/shared";
import type { CreateRoleInput, ReplaceRequirementsInput, UpdateRoleInput } from "@ii/validation";
import type { PersonView, RequirementView, RoleCardView, RoleDetailView } from "@/lib/views/roles";
import { visibleRoleIds } from "./visibility";

/** Build card views for a set of roles with batched queries (no per-role round trips). */
async function toCards(scope: Scope, roles: JobRole[]): Promise<RoleCardView[]> {
  const ids = roles.map((r) => r.id);
  // Sequential on purpose: one transaction = one connection, which runs one query at a time.
  const counts = await roleCounts(scope, ids);
  const latest = await latestRubricVersions(scope, ids);
  const requirements = await listRequirementsForRoles(scope, ids);
  const managers = await listHiringManagers(scope, ids);
  const competencies = await listCompetencies(
    scope,
    [...latest.values()].map((v) => v.id),
  );

  const group = <T>(items: T[], key: (t: T) => string) => {
    const map = new Map<string, T[]>();
    for (const item of items) map.set(key(item), [...(map.get(key(item)) ?? []), item]);
    return map;
  };
  const compsByVersion = group(competencies, (c) => c.rubricVersionId);
  const reqsByRole = group(requirements, (r) => r.jobRoleId);
  const managersByRole = group(managers, (m) => m.roleId);

  return roles.map((r) => {
    const c = counts.get(r.id);
    return {
      id: r.id,
      title: r.title,
      team: r.team,
      seniority: r.seniority,
      employmentType: r.employmentType,
      locationType: r.locationType,
      salaryRange: r.salaryRange,
      status: r.status,
      interviewLanguage: isInterviewLanguage(r.interviewLanguage) ? r.interviewLanguage : "en",
      createdAt: r.createdAt.toISOString(),
      counts: {
        applicants: c?.applicants ?? 0,
        interviewing: c?.interviewing ?? 0,
        hired: c?.hired ?? 0,
      },
      competencies: (compsByVersion.get(latest.get(r.id)?.id ?? "") ?? []).map((c) => ({
        name: c.name,
        weight: c.defaultWeight,
      })),
      requirements: (reqsByRole.get(r.id) ?? []).map(toRequirementView),
      hiringManagers: (managersByRole.get(r.id) ?? []).map((m): PersonView => ({
        userId: m.userId,
        name: m.displayName ?? m.email,
      })),
    };
  });
}

function toRequirementView(r: { id: string; text: string; priority: "must" | "nice" }) {
  return { id: r.id, text: r.text, priority: r.priority } satisfies RequirementView;
}

/** Members who can be assigned as hiring managers (for the role form). */
export async function listHiringManagerOptions(scope: Scope): Promise<PersonView[]> {
  return (await listMembers(scope))
    .filter((m) => m.role === "hiring_manager")
    .map((m) => ({ userId: m.userId, name: m.displayName ?? m.email }));
}

export async function listRoleCards(
  scope: Scope,
  role: Role,
  opts: { status?: JobRoleStatus; q?: string } = {},
): Promise<RoleCardView[]> {
  const visibleIds = await visibleRoleIds(scope, role);
  return toCards(scope, await listRoles(scope, { ...opts, visibleIds }));
}

/** Load a role the caller may see, or throw NOT_FOUND (hiring managers: assigned roles only). */
export async function requireVisibleRole(
  scope: Scope,
  role: Role,
  roleId: string,
): Promise<{ row: JobRole; visible: RoleVisibility }> {
  const visible = await visibleRoleIds(scope, role);
  const row = await getRole(scope, roleId, visible);
  if (!row) throw errors.notFound("Role");
  return { row, visible };
}

export async function getRoleDetail(
  scope: Scope,
  role: Role,
  roleId: string,
): Promise<RoleDetailView> {
  const { row } = await requireVisibleRole(scope, role, roleId);
  return toDetail(scope, row);
}

async function toDetail(scope: Scope, row: JobRole): Promise<RoleDetailView> {
  const [card] = await toCards(scope, [row]);
  return { ...card!, description: row.description, updatedAt: row.updatedAt.toISOString() };
}

/** Hiring managers must be members of this workspace with the hiring-manager role (Req 2.1). */
async function assertHiringManagers(scope: Scope, userIds: string[]): Promise<void> {
  if (userIds.length === 0) return;
  const eligible = new Set(
    (await listMembers(scope)).filter((m) => m.role === "hiring_manager").map((m) => m.userId),
  );
  if (userIds.some((id) => !eligible.has(id))) {
    throw errors.validation({
      in: "body",
      issues: [
        { path: "hiringManagerIds", message: "Choose members with the hiring manager role" },
      ],
    });
  }
}

export async function createRole(scope: Scope, input: CreateRoleInput): Promise<RoleDetailView> {
  const userId = scope.ctx.userId;
  if (!userId) throw errors.unauthenticated();
  const { hiringManagerIds, ...fields } = input;
  await assertHiringManagers(scope, hiringManagerIds);
  const row = await insertRole(scope, { ...fields, createdBy: userId });
  await setHiringManagers(scope, row.id, hiringManagerIds);
  await recordAudit(scope, {
    action: "role.created",
    resourceType: "job_role",
    resourceId: row.id,
    metadata: { status: row.status, hiringManagers: hiringManagerIds.length },
  });
  return toDetail(scope, row);
}

export async function updateRoleDetails(
  scope: Scope,
  role: Role,
  roleId: string,
  input: UpdateRoleInput,
): Promise<RoleDetailView> {
  await requireVisibleRole(scope, role, roleId);
  const { hiringManagerIds, ...fields } = input;
  if (hiringManagerIds) await assertHiringManagers(scope, hiringManagerIds);
  const row =
    Object.keys(fields).length > 0
      ? await updateRole(scope, roleId, fields)
      : await getRole(scope, roleId);
  if (!row) throw errors.notFound("Role");
  if (hiringManagerIds) await setHiringManagers(scope, roleId, hiringManagerIds);
  await recordAudit(scope, {
    action: "role.updated",
    resourceType: "job_role",
    resourceId: roleId,
    // Field names only: never the job description or other text (Req 2.2).
    metadata: {
      fields: [...Object.keys(fields), ...(hiringManagerIds ? ["hiringManagerIds"] : [])].sort(),
    },
  });
  return toDetail(scope, row);
}

export async function replaceRoleRequirements(
  scope: Scope,
  role: Role,
  roleId: string,
  input: ReplaceRequirementsInput,
): Promise<RequirementView[]> {
  await requireVisibleRole(scope, role, roleId);
  const before = (await listRequirements(scope, roleId)).length;
  const rows = await replaceRequirements(scope, roleId, input.requirements);
  await recordAudit(scope, {
    action: "role.requirements_updated",
    resourceType: "job_role",
    resourceId: roleId,
    metadata: {
      before,
      after: rows.length,
      must: rows.filter((r) => r.priority === "must").length,
    },
  });
  return rows.map(toRequirementView);
}
