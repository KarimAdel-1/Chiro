import "server-only";
import { comparisonHash } from "@ii/ai/assessment";
import {
  confirmedScoresForApplications,
  getAssessmentDetail,
  getCandidate,
  getComparison,
  latestWorkflowRunFor,
  recordAudit,
  type Scope,
} from "@ii/database";
import { errors, LEVEL_POINTS, type RatingLevel, type Role } from "@ii/shared";
import { aiEnabled, getWorkflowStarter, mapAiStartError } from "../ai";
import { requireVisibleApplication } from "./applications";
import { requireVisibleRole } from "./roles";

/**
 * Comparison (spec 03 Req 8, D14): a grid of 2–5 candidates' confirmed ratings on one role, and
 * on request the comparison agent's summary of differences. Never a ranking or a preferred
 * candidate: the grid keeps the order people picked, and the summary has no field for one.
 */

const KEYS = ["A", "B", "C", "D", "E"];

export type ComparisonView = {
  role: { id: string; title: string };
  candidates: {
    key: string;
    applicationId: string;
    name: string;
    score: number | null;
    coverage: number;
    knockOutFlags: { id: string; label: string }[];
    levels: Record<string, { level: RatingLevel; points: number | null } | undefined>;
  }[];
  competencies: { id: string; label: string; weight: number }[];
  summary: {
    competencies: { id: string; label: string; differences: string; missing: string[] }[];
  } | null;
  state: "none" | "running" | "ready";
  canSummarise: boolean;
};

async function load(scope: Scope, role: Role, roleId: string, applicationIds: string[]) {
  const { row } = await requireVisibleRole(scope, role, roleId);
  for (const id of applicationIds) {
    const app = await requireVisibleApplication(scope, role, id);
    if (app.jobRoleId !== roleId) throw errors.notFound("Application");
  }
  const scores = await confirmedScoresForApplications(scope, applicationIds);
  const missing = applicationIds.filter((id) => !scores.has(id));
  if (missing.length)
    throw errors.validation({
      in: "query",
      issues: [{ path: "apps", message: "Every candidate compared needs a confirmed score" }],
    });
  return { row, scores };
}

export async function getComparisonView(
  scope: Scope,
  role: Role,
  roleId: string,
  applicationIds: string[],
): Promise<ComparisonView> {
  const { row, scores } = await load(scope, role, roleId, applicationIds);
  const competencies = new Map<string, { id: string; label: string; weight: number }>();
  const candidates: ComparisonView["candidates"] = [];
  for (const [i, applicationId] of applicationIds.entries()) {
    const s = scores.get(applicationId)!;
    const d = (await getAssessmentDetail(scope, s.assessmentId))!;
    const app = await requireVisibleApplication(scope, role, applicationId);
    const candidate = await getCandidate(scope, app.candidateId);
    const levels: ComparisonView["candidates"][number]["levels"] = {};
    for (const r of d.ratings) {
      const id = r.competencyId ?? r.languageId!;
      if (!competencies.has(id)) competencies.set(id, { id, label: r.label, weight: r.weight });
      if (r.confirmedLevel)
        levels[id] = {
          level: r.confirmedLevel,
          points: r.confirmedLevel === "not_assessed" ? null : LEVEL_POINTS[r.confirmedLevel],
        };
    }
    candidates.push({
      key: KEYS[i]!,
      applicationId,
      name: candidate?.fullName ?? "Candidate",
      score: s.score,
      coverage: s.coverage,
      knockOutFlags: s.knockOutFlags,
      levels,
    });
  }
  const hash = comparisonHash(
    applicationIds.map((id) => ({
      applicationId: id,
      computedAt: scores.get(id)!.computedAt.toISOString(),
    })),
  );
  const cached = await getComparison(scope, hash);
  const run = await latestWorkflowRunFor(scope, "assessment.compare", "roleId", roleId);
  const running = !cached && run && (run.status === "queued" || run.status === "running");
  return {
    role: { id: row.id, title: row.title },
    candidates,
    competencies: [...competencies.values()],
    summary: cached ? (cached.output as ComparisonView["summary"]) : null,
    state: cached ? "ready" : running ? "running" : "none",
    canSummarise: aiEnabled() && !cached && !running,
  };
}

export async function startComparison(
  scope: Scope,
  role: Role,
  roleId: string,
  applicationIds: string[],
): Promise<ComparisonView> {
  const { scores } = await load(scope, role, roleId, applicationIds);
  if (!aiEnabled()) throw errors.aiNotConfigured();
  const hash = comparisonHash(
    applicationIds.map((id) => ({
      applicationId: id,
      computedAt: scores.get(id)!.computedAt.toISOString(),
    })),
  );
  if (!(await getComparison(scope, hash))) {
    try {
      const started = await getWorkflowStarter().start(
        { workspaceId: scope.ctx.workspaceId, userId: scope.ctx.userId },
        "assessment.compare",
        { roleId, applicationIds },
        { idempotencyKey: `assessment.compare:${hash}` },
      );
      if (started.created)
        await recordAudit(scope, {
          action: "comparison.requested",
          resourceType: "job_role",
          resourceId: roleId,
          metadata: { applications: applicationIds.length, workflowRunId: started.run.id },
        });
    } catch (err) {
      mapAiStartError(err);
    }
  }
  return getComparisonView(scope, role, roleId, applicationIds);
}
