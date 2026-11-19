import {
  confirmedScoresForApplications,
  getAssessmentDetail,
  getRole,
  saveComparison,
  type Scope,
} from "@ii/database";
import { RATING_LABELS } from "@ii/shared";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import type { AgentExecutor } from "../runtime/executor";
import { WorkflowError } from "../runtime/nodes";
import type { WorkflowDefinition, WorkflowRuntime } from "../runtime/runner";
import { comparisonAgent, type ComparisonInput, type ComparisonOutput } from "./assessment-agents";
import { comparisonHash } from "./assessment-core";
import type { SafetyChecker } from "./interview-prep-validate";
import { WORKFLOW_SPECS } from "./specs";

/**
 * `assessment.compare` (spec 03 Req 8, D14): how 2–5 candidates' confirmed ratings differ, per
 * competency. Inputs are confirmed levels, rationales and quotes only, under letters (A, B, …),
 * never names. The output has no preference field; every sentence passes the fairness guard,
 * which fails closed. The summary is stored under a hash of the inputs and reused until a
 * confirmed rating changes.
 */

export type ComparisonSummaryView = {
  keys: { key: string; applicationId: string }[];
  competencies: {
    id: string;
    label: string;
    differences: string;
    missing: string[];
  }[];
};

type Loaded = {
  hash: string;
  input: ComparisonInput;
  keys: { key: string; applicationId: string }[];
  labels: Record<string, string>;
};

const State = Annotation.Root({
  roleId: Annotation<string>(),
  applicationIds: Annotation<string[]>(),
  loaded: Annotation<Loaded>(),
  /** ADR-029. */
  language: Annotation<string>(),
  summary: Annotation<ComparisonSummaryView>(),
});
type S = typeof State.State;

const KEYS = ["A", "B", "C", "D", "E"];

/** The confirmed ratings of each application's current assessment (D9), keyed by letter. */
export async function loadComparisonInput(scope: Scope, applicationIds: string[]): Promise<Loaded> {
  const scores = await confirmedScoresForApplications(scope, applicationIds);
  if (applicationIds.some((id) => !scores.has(id)))
    throw new WorkflowError("COMPARE_NOT_CONFIRMED");
  const labels: Record<string, string> = {};
  const candidates: ComparisonInput["candidates"] = [];
  const keys: Loaded["keys"] = [];
  for (const [i, applicationId] of applicationIds.entries()) {
    const d = await getAssessmentDetail(scope, scores.get(applicationId)!.assessmentId);
    if (!d) throw new WorkflowError("COMPARE_NOT_CONFIRMED");
    const key = KEYS[i]!;
    keys.push({ key, applicationId });
    candidates.push({
      key,
      ratings: d.ratings
        .filter((r) => r.confirmedLevel !== null)
        .map((r) => {
          const id = r.competencyId ?? r.languageId!;
          labels[id] = r.label;
          return {
            competencyId: id,
            level: RATING_LABELS[r.confirmedLevel!],
            rationale: r.rationale,
            quotes: r.evidence
              .filter((e) => e.supports)
              .slice(0, 2)
              .map((e) => e.evidence.quote),
          };
        }),
    });
  }
  return {
    hash: comparisonHash(
      applicationIds.map((id) => ({
        applicationId: id,
        computedAt: scores.get(id)!.computedAt.toISOString(),
      })),
    ),
    input: {
      competencies: Object.entries(labels).map(([id, name]) => ({ id, name })),
      candidates,
    },
    keys,
    labels,
  };
}

export function comparisonWorkflow(deps: {
  executor: AgentExecutor;
  safety: SafetyChecker;
}): WorkflowDefinition<{ roleId: string; applicationIds: string[] }> {
  return {
    ...WORKFLOW_SPECS["assessment.compare"],
    build(runtime: WorkflowRuntime, checkpointer) {
      return new StateGraph(State)
        .addNode("load", async (s: S): Promise<Partial<S>> => ({
          loaded: await runtime.withScope((scope) => loadComparisonInput(scope, s.applicationIds)),
          language: await runtime.withScope(
            async (scope) => (await getRole(scope, s.roleId))?.interviewLanguage ?? "en",
          ),
        }))
        .addNode("compare", async (s: S): Promise<Partial<S>> => {
          const l = s.loaded;
          const out = (
            await deps.executor.run<ComparisonOutput>(comparisonAgent.id, l.input, {
              ...runtime.agentContext,
              language: s.language,
            })
          ).output;
          const known = new Set(Object.keys(l.labels));
          const keys = new Set(l.keys.map((k) => k.key));
          const rows = out.competencies.filter((c) => known.has(c.competencyId));
          const { verdicts } = rows.length
            ? await deps.safety.check(
                rows.map((r) => r.differences),
                "report",
                {
                  workspace: runtime.workspace,
                  workflowRunId: runtime.runId,
                  budget: runtime.budget,
                  signal: runtime.signal,
                },
              )
            : { verdicts: [] };
          if (verdicts.some((v) => !v.allowed && v.by === "fail_closed"))
            throw new WorkflowError("SAFETY_CHECK_UNAVAILABLE");
          return {
            summary: {
              keys: l.keys,
              competencies: rows.map((r, i) => ({
                id: r.competencyId,
                label: l.labels[r.competencyId]!,
                differences: verdicts[i]?.allowed === false ? "" : r.differences.trim(),
                missing: r.perCandidate
                  .filter((p) => p.missing && keys.has(p.key))
                  .map((p) => p.key),
              })),
            },
          };
        })
        .addNode("store", async (s: S): Promise<Partial<S>> => {
          await runtime.withScope((scope) =>
            saveComparison(scope, {
              roleId: s.roleId,
              applicationIds: s.applicationIds,
              inputHash: s.loaded.hash,
              output: s.summary,
              workflowRunId: runtime.runId,
              createdBy: runtime.workspace.userId,
            }),
          );
          return {};
        })
        .addEdge(START, "load")
        .addEdge("load", "compare")
        .addEdge("compare", "store")
        .addEdge("store", END)
        .compile({ checkpointer });
    },
  };
}
