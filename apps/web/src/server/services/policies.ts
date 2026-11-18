import "server-only";
import {
  combinePolicies,
  getCurrentPolicy,
  getKbDocument,
  getUserSummaries,
  insertPolicyVersion,
  listPolicyVersions,
  listQuestionBankAnswers,
  loadPolicyRoleFacts,
  recordAudit,
  saveQuestionBankAnswer,
  type HiringPolicy,
  type Scope,
} from "@ii/database";
import { canEditPolicy, DEFAULT_COVERAGE_THRESHOLD, errors, type Role } from "@ii/shared";
import type {
  EffectivePolicy,
  PolicyKnockOut,
  PolicyLanguage,
  PolicyRule,
  RolePolicyInput,
  WorkspacePolicyInput,
} from "@ii/validation";
import { requireVisibleRole } from "./roles";

/**
 * Hiring policy (spec 03 Req 1, D5, D6): the workspace policy and per-role policies, each save a
 * new version. Read by anyone who can see the role; edited by owners, and by recruiters when the
 * owner turned that on. Audited with version numbers only.
 */

export type PolicyVersionView = {
  version: number;
  createdAt: string;
  createdBy: string | null;
};

export type WorkspacePolicyView = {
  version: number;
  coverageThreshold: number;
  knockOuts: PolicyKnockOut[];
  languages: PolicyLanguage[];
  rules: PolicyRule[];
  recruitersCanEdit: boolean;
  canEdit: boolean;
  /** Only owners change the recruiter switch (D6). */
  canChangeRecruiterSwitch: boolean;
  history: PolicyVersionView[];
};

export type RolePolicyView = {
  role: { id: string; title: string };
  rubric: { id: string; version: number; status: string } | null;
  competencies: { id: string; name: string; defaultWeight: number }[];
  requirements: { id: string; text: string; priority: "must" | "nice" }[];
  policy: {
    version: number;
    weights: Record<string, number>;
    mustHaves: string[] | null;
    knockOuts: PolicyKnockOut[];
    languages: PolicyLanguage[];
    rules: PolicyRule[];
  };
  effective: EffectivePolicy;
  workspace: { knockOuts: PolicyKnockOut[]; languages: PolicyLanguage[]; rules: PolicyRule[] };
  canEdit: boolean;
  history: PolicyVersionView[];
};

async function history(scope: Scope, roleId: string | null): Promise<PolicyVersionView[]> {
  const rows = await listPolicyVersions(scope, roleId, 10);
  const people = await getUserSummaries(scope, [
    ...new Set(rows.map((r) => r.createdBy).filter((x): x is string => !!x)),
  ]);
  return rows.map((r) => ({
    version: r.version,
    createdAt: r.createdAt.toISOString(),
    createdBy: r.createdBy
      ? (people.get(r.createdBy)?.displayName ?? people.get(r.createdBy)?.email ?? null)
      : null,
  }));
}

function workspaceView(
  p: HiringPolicy | null,
  role: Role,
  hist: PolicyVersionView[],
): WorkspacePolicyView {
  const recruitersCanEdit = p?.recruitersCanEdit ?? false;
  return {
    version: p?.version ?? 0,
    coverageThreshold: p?.coverageThreshold ?? DEFAULT_COVERAGE_THRESHOLD,
    knockOuts: p?.knockOuts ?? [],
    languages: p?.languages ?? [],
    rules: p?.rules ?? [],
    recruitersCanEdit,
    canEdit: canEditPolicy(role, recruitersCanEdit),
    canChangeRecruiterSwitch: role === "owner",
    history: hist,
  };
}

export async function getWorkspacePolicy(scope: Scope, role: Role): Promise<WorkspacePolicyView> {
  const [p, hist] = await Promise.all([getCurrentPolicy(scope, null), history(scope, null)]);
  return workspaceView(p, role, hist);
}

export async function updateWorkspacePolicy(
  scope: Scope,
  role: Role,
  body: WorkspacePolicyInput,
): Promise<WorkspacePolicyView> {
  const current = await getCurrentPolicy(scope, null);
  const recruitersCanEdit = current?.recruitersCanEdit ?? false;
  if (!canEditPolicy(role, recruitersCanEdit)) throw errors.forbidden();
  if (role !== "owner" && body.recruitersCanEdit !== recruitersCanEdit) throw errors.forbidden();
  const res = await insertPolicyVersion(scope, {
    roleId: null,
    baseVersion: body.baseVersion,
    coverageThreshold: body.coverageThreshold,
    weights: {},
    mustHaves: null,
    knockOuts: body.knockOuts,
    languages: body.languages,
    rules: body.rules,
    recruitersCanEdit: body.recruitersCanEdit,
    createdBy: scope.ctx.userId,
  });
  if ("conflict" in res)
    throw errors.conflict(
      "Someone saved the policy since you opened it. Reload to see their version.",
    );
  await recordAudit(scope, {
    action: "policy.updated",
    resourceType: "workspace",
    resourceId: scope.ctx.workspaceId,
    metadata: { level: "workspace", version: res.policy.version },
  });
  return getWorkspacePolicy(scope, role);
}

export async function getRolePolicy(
  scope: Scope,
  role: Role,
  roleId: string,
): Promise<RolePolicyView> {
  const { row } = await requireVisibleRole(scope, role, roleId);
  const [facts, workspace, rolePolicy, hist] = await Promise.all([
    loadPolicyRoleFacts(scope, roleId),
    getCurrentPolicy(scope, null),
    getCurrentPolicy(scope, roleId),
    history(scope, roleId),
  ]);
  return {
    role: { id: row.id, title: row.title },
    rubric: facts.rubricVersion,
    competencies: facts.competencyRows,
    requirements: facts.requirementRows,
    policy: {
      version: rolePolicy?.version ?? 0,
      weights: rolePolicy?.weights ?? {},
      mustHaves: rolePolicy?.mustHaves ?? null,
      knockOuts: rolePolicy?.knockOuts ?? [],
      languages: rolePolicy?.languages ?? [],
      rules: rolePolicy?.rules ?? [],
    },
    effective: combinePolicies(workspace, rolePolicy, facts),
    workspace: {
      knockOuts: workspace?.knockOuts ?? [],
      languages: workspace?.languages ?? [],
      rules: workspace?.rules ?? [],
    },
    canEdit: canEditPolicy(role, workspace?.recruitersCanEdit ?? false),
    history: hist,
  };
}

export async function updateRolePolicy(
  scope: Scope,
  role: Role,
  roleId: string,
  body: RolePolicyInput,
): Promise<RolePolicyView> {
  await requireVisibleRole(scope, role, roleId);
  const workspace = await getCurrentPolicy(scope, null);
  if (!canEditPolicy(role, workspace?.recruitersCanEdit ?? false)) throw errors.forbidden();
  const facts = await loadPolicyRoleFacts(scope, roleId);
  const competencyIds = new Set(facts.competencies.map((c) => c.id));
  const requirementIds = new Set(facts.requirementIds);
  const badWeight = Object.keys(body.weights).find((id) => !competencyIds.has(id));
  const badMust = body.mustHaves?.find((id) => !requirementIds.has(id));
  if (badWeight || badMust)
    throw errors.validation({
      in: "body",
      issues: [
        {
          path: badWeight ? "weights" : "mustHaves",
          message: badWeight
            ? "A weight names a competency that isn't in this role's rubric"
            : "A must-have names a requirement that isn't on this role",
        },
      ],
    });
  const res = await insertPolicyVersion(scope, {
    roleId,
    baseVersion: body.baseVersion,
    coverageThreshold: null,
    weights: body.weights,
    mustHaves: body.mustHaves,
    knockOuts: body.knockOuts,
    languages: body.languages,
    rules: body.rules,
    recruitersCanEdit: false,
    createdBy: scope.ctx.userId,
  });
  if ("conflict" in res)
    throw errors.conflict(
      "Someone saved this role's policy since you opened it. Reload to see their version.",
    );
  await recordAudit(scope, {
    action: "policy.updated",
    resourceType: "job_role",
    resourceId: roleId,
    metadata: { level: "role", version: res.policy.version },
  });
  return getRolePolicy(scope, role, roleId);
}

/* ------------------------------------------------------------------ question-bank answers */

export async function listBankAnswers(scope: Scope, kbDocumentId?: string) {
  const rows = await listQuestionBankAnswers(scope, kbDocumentId);
  return rows.map((r) => ({
    kbDocumentId: r.kbDocumentId,
    chunkRef: r.chunkRef,
    keyPoints: r.keyPoints,
    version: r.version,
  }));
}

export async function saveBankAnswer(
  scope: Scope,
  role: Role,
  body: { kbDocumentId: string; chunkRef: string; keyPoints: string[] },
) {
  const workspace = await getCurrentPolicy(scope, null);
  if (!canEditPolicy(role, workspace?.recruitersCanEdit ?? false)) throw errors.forbidden();
  const doc = await getKbDocument(scope, body.kbDocumentId);
  if (!doc || doc.kind !== "question_bank") throw errors.notFound("Question bank");
  const row = await saveQuestionBankAnswer(scope, { ...body, createdBy: scope.ctx.userId });
  await recordAudit(scope, {
    action: "question_bank.answer_saved",
    resourceType: "kb_document",
    resourceId: body.kbDocumentId,
    metadata: { version: row.version, points: row.keyPoints.length },
  });
  return {
    kbDocumentId: row.kbDocumentId,
    chunkRef: row.chunkRef,
    keyPoints: row.keyPoints,
    version: row.version,
  };
}
