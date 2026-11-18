import { and, desc, eq, isNull, sql } from "drizzle-orm";
import { DEFAULT_COVERAGE_THRESHOLD } from "@ii/shared";
import type { EffectivePolicy, PolicyKnockOut, PolicyLanguage, PolicyRule } from "@ii/validation";
import type { Scope } from "../context";
import { pgErrorCode } from "../pg-errors";
import { listRequirements } from "./roles";
import { getRubricVersion, listCompetencies, listRubricVersions } from "./rubrics";
import {
  type RubricVersion,
  hiringPolicies,
  questionBankAnswers,
  type HiringPolicy,
  type QuestionBankAnswer,
} from "../schema";

/**
 * Hiring policy versions (spec 03 D5, Req 1) and question-bank answers (FR-1503). Every save is a
 * new immutable row; the latest version per (workspace, role) is current.
 */

const ws = (scope: Scope) => scope.ctx.workspaceId;
const roleFilter = (roleId: string | null) =>
  roleId === null ? isNull(hiringPolicies.roleId) : eq(hiringPolicies.roleId, roleId);

/** The current workspace policy (`roleId` null) or role policy, or null before the first save. */
export async function getCurrentPolicy(
  scope: Scope,
  roleId: string | null,
): Promise<HiringPolicy | null> {
  const [row] = await scope.tx
    .select()
    .from(hiringPolicies)
    .where(and(eq(hiringPolicies.workspaceId, ws(scope)), roleFilter(roleId)))
    .orderBy(desc(hiringPolicies.version))
    .limit(1);
  return row ?? null;
}

export async function getPolicyById(scope: Scope, id: string): Promise<HiringPolicy | null> {
  const [row] = await scope.tx
    .select()
    .from(hiringPolicies)
    .where(and(eq(hiringPolicies.workspaceId, ws(scope)), eq(hiringPolicies.id, id)));
  return row ?? null;
}

/** Version history, newest first (who and when; the rows themselves). */
export async function listPolicyVersions(
  scope: Scope,
  roleId: string | null,
  limit = 20,
): Promise<HiringPolicy[]> {
  return scope.tx
    .select()
    .from(hiringPolicies)
    .where(and(eq(hiringPolicies.workspaceId, ws(scope)), roleFilter(roleId)))
    .orderBy(desc(hiringPolicies.version))
    .limit(limit);
}

export type NewPolicyVersion = {
  roleId: string | null;
  /** The version the editor started from; anything newer is a conflict. 0 = none yet. */
  baseVersion: number;
  coverageThreshold: number | null;
  weights: Record<string, number>;
  mustHaves: string[] | null;
  knockOuts: PolicyKnockOut[];
  languages: PolicyLanguage[];
  rules: PolicyRule[];
  recruitersCanEdit: boolean;
  createdBy: string | null;
};

/**
 * Save a new version (Req 1.3). `{ conflict }` when someone saved since `baseVersion` (or saved
 * the same version at the same moment): the caller shows the current one.
 */
export async function insertPolicyVersion(
  scope: Scope,
  p: NewPolicyVersion,
): Promise<{ policy: HiringPolicy } | { conflict: HiringPolicy | null }> {
  const current = await getCurrentPolicy(scope, p.roleId);
  if ((current?.version ?? 0) !== p.baseVersion) return { conflict: current };
  try {
    const [row] = await scope.tx
      .insert(hiringPolicies)
      .values({
        workspaceId: ws(scope),
        roleId: p.roleId,
        version: p.baseVersion + 1,
        coverageThreshold: p.roleId === null ? p.coverageThreshold : null,
        weights: p.roleId === null ? {} : p.weights,
        mustHaves: p.roleId === null ? null : p.mustHaves,
        knockOuts: p.knockOuts,
        languages: p.languages,
        rules: p.rules,
        recruitersCanEdit: p.roleId === null ? p.recruitersCanEdit : false,
        createdBy: p.createdBy,
      })
      .returning();
    return { policy: row! };
  } catch (err) {
    if (pgErrorCode(err) === "23505") return { conflict: await getCurrentPolicy(scope, p.roleId) };
    throw err;
  }
}

/** What the effective policy needs to know about the role (from its current rubric). */
export type PolicyRoleFacts = {
  competencies: { id: string; defaultWeight: number }[];
  /** The role's requirements with priority `must` (the default must-haves, D5). */
  mustRequirementIds: string[];
  /** All requirement IDs, so a stale must-have ID is dropped. */
  requirementIds: string[];
};

const versionOf = (p: HiringPolicy | null) => p?.version ?? 0;

/**
 * The role policy over the workspace policy (D5), pure. Weights default to each competency's
 * default weight; IDs that no longer exist in the role are ignored; knock-outs, languages and
 * rules are the workspace's followed by the role's.
 */
export function combinePolicies(
  workspace: HiringPolicy | null,
  role: HiringPolicy | null,
  facts: PolicyRoleFacts,
): EffectivePolicy {
  const weights: Record<string, number> = {};
  for (const c of facts.competencies) {
    const w = role?.weights[c.id];
    weights[c.id] = Number.isInteger(w) && w! >= 1 && w! <= 10 ? w! : c.defaultWeight;
  }
  const known = new Set(facts.requirementIds);
  const mustHaves = (role?.mustHaves ?? facts.mustRequirementIds).filter((id) => known.has(id));
  return {
    workspacePolicyId: workspace?.id ?? null,
    rolePolicyId: role?.id ?? null,
    version: `${versionOf(workspace)}.${versionOf(role)}`,
    coverageThreshold: workspace?.coverageThreshold ?? DEFAULT_COVERAGE_THRESHOLD,
    weights,
    mustHaves,
    knockOuts: [...(workspace?.knockOuts ?? []), ...(role?.knockOuts ?? [])],
    languages: [...(workspace?.languages ?? []), ...(role?.languages ?? [])],
    rules: [...(workspace?.rules ?? []), ...(role?.rules ?? [])],
    recruitersCanEdit: workspace?.recruitersCanEdit ?? false,
  };
}

/** The effective policy for a role right now. */
export async function getEffectivePolicy(
  scope: Scope,
  roleId: string,
  facts: PolicyRoleFacts,
): Promise<EffectivePolicy> {
  const [workspace, role] = await Promise.all([
    getCurrentPolicy(scope, null),
    getCurrentPolicy(scope, roleId),
  ]);
  return combinePolicies(workspace, role, facts);
}

/* ------------------------------------------------------------------ question-bank answers */

/** Save key points for a question-bank chunk as a new version. */
export async function saveQuestionBankAnswer(
  scope: Scope,
  a: { kbDocumentId: string; chunkRef: string; keyPoints: string[]; createdBy: string | null },
): Promise<QuestionBankAnswer> {
  const [latest] = await scope.tx
    .select({ version: questionBankAnswers.version })
    .from(questionBankAnswers)
    .where(
      and(
        eq(questionBankAnswers.workspaceId, ws(scope)),
        eq(questionBankAnswers.kbDocumentId, a.kbDocumentId),
        eq(questionBankAnswers.chunkRef, a.chunkRef),
      ),
    )
    .orderBy(desc(questionBankAnswers.version))
    .limit(1);
  const [row] = await scope.tx
    .insert(questionBankAnswers)
    .values({
      workspaceId: ws(scope),
      kbDocumentId: a.kbDocumentId,
      chunkRef: a.chunkRef,
      keyPoints: a.keyPoints,
      version: (latest?.version ?? 0) + 1,
      createdBy: a.createdBy,
    })
    .returning();
  return row!;
}

/** The current answer of every chunk (optionally of one document). */
export async function listQuestionBankAnswers(
  scope: Scope,
  kbDocumentId?: string,
): Promise<QuestionBankAnswer[]> {
  const rows = await scope.tx
    .selectDistinctOn([questionBankAnswers.kbDocumentId, questionBankAnswers.chunkRef])
    .from(questionBankAnswers)
    .where(
      and(
        eq(questionBankAnswers.workspaceId, ws(scope)),
        kbDocumentId ? eq(questionBankAnswers.kbDocumentId, kbDocumentId) : sql`true`,
      ),
    )
    .orderBy(
      questionBankAnswers.kbDocumentId,
      questionBankAnswers.chunkRef,
      desc(questionBankAnswers.version),
    );
  return rows;
}

/**
 * The role facts the effective policy needs, from a rubric version (the interview's, or by
 * default the role's latest published version, else its latest draft).
 */
export async function loadPolicyRoleFacts(
  scope: Scope,
  roleId: string,
  rubricVersionId?: string | null,
): Promise<
  PolicyRoleFacts & {
    rubricVersion: { id: string; version: number; status: string } | null;
    competencyRows: { id: string; name: string; defaultWeight: number }[];
    requirementRows: { id: string; text: string; priority: "must" | "nice" }[];
  }
> {
  let version: RubricVersion | null = null;
  if (rubricVersionId) version = await getRubricVersion(scope, roleId, rubricVersionId);
  if (!version) {
    const all = await listRubricVersions(scope, roleId);
    version =
      [...all].filter((v) => v.status === "published").sort((a, b) => b.version - a.version)[0] ??
      [...all].sort((a, b) => b.version - a.version)[0] ??
      null;
  }
  const [competencies, requirements] = await Promise.all([
    version ? listCompetencies(scope, [version.id]) : Promise.resolve([]),
    listRequirements(scope, roleId),
  ]);
  return {
    rubricVersion: version
      ? { id: version.id, version: version.version, status: version.status }
      : null,
    competencies: competencies.map((c) => ({ id: c.id, defaultWeight: c.defaultWeight })),
    competencyRows: competencies.map((c) => ({
      id: c.id,
      name: c.name,
      defaultWeight: c.defaultWeight,
    })),
    mustRequirementIds: requirements.filter((r) => r.priority === "must").map((r) => r.id),
    requirementIds: requirements.map((r) => r.id),
    requirementRows: requirements.map((r) => ({ id: r.id, text: r.text, priority: r.priority })),
  };
}
