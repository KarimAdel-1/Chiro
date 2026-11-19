import {
  getRole,
  insertRubricVersion,
  listRequirements,
  listRubricVersions,
  lockRubricVersions,
  recordAudit,
  replaceCompetencies,
  type CompetencyFields,
  type CompetencySource,
} from "@ii/database";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import type { AgentDefinition } from "../registry/agents";
import type { AgentExecutor } from "../runtime/executor";
import { WorkflowError } from "../runtime/nodes";
import type { WorkflowDefinition } from "../runtime/runner";
import type { SafetyFilter } from "../safety/classifier";
import { locateQuote } from "../safety/locate";
import { WORKFLOW_SPECS } from "./specs";

/**
 * AI rubric drafting (spec 04 Req 5): role → `roles.rubric_drafter` → sources checked in code →
 * safety screen → a new **draft** version with `origin = ai`. The AI never publishes or locks a
 * version (Req 5.4); a person reviews it in the rubric editor.
 */

const Anchor = z.string().min(1).max(600);
const DraftedCompetency = z.object({
  name: z.string().min(2).max(100),
  description: z.string().max(1000),
  indicators: z.array(z.string().min(1).max(300)).max(5),
  anchors: z.object({ below: Anchor, partially_meets: Anchor, meets: Anchor, exceeds: Anchor }),
  defaultWeight: z.number().int().min(1).max(5),
  sources: z
    .array(
      z.object({
        requirementId: z.string().max(64).nullable(),
        jobDescriptionQuote: z.string().max(400).nullable(),
      }),
    )
    .min(1)
    .max(5),
});
export const RubricDraftOutput = z.object({
  competencies: z.array(DraftedCompetency).min(1).max(10),
});
export type RubricDraftOutput = z.infer<typeof RubricDraftOutput>;

const DrafterInput = z.object({
  roleTitle: z.string().min(1),
  seniority: z.string(),
  requirements: z.array(z.object({ id: z.string(), priority: z.string(), text: z.string() })),
  jobDescription: z.string(),
});
type DrafterInput = z.infer<typeof DrafterInput>;

export const RUBRIC_DRAFTER = { id: "roles.rubric_drafter", version: 1 } as const;

export const rubricDrafterAgent: AgentDefinition<DrafterInput, RubricDraftOutput> = {
  ...RUBRIC_DRAFTER,
  description:
    "Drafts competencies with behavioural anchors from a role's requirements and job description.",
  tier: "balanced",
  prompt: { id: "rubric.draft", version: 1 },
  input: DrafterInput,
  output: RubricDraftOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 12_000, maxOutputTokens: 6_000, maxCostUsd: 0.1 },
  timeoutMs: 120_000,
  retry: { maxAttempts: 2 },
  permissions: ["roles.manage"],
  promptVariables: (i) => ({
    role_title: i.roleTitle,
    seniority: i.seniority || "not stated",
    requirements: {
      id: "requirements",
      text: i.requirements.length
        ? i.requirements.map((r) => `[${r.id}] (${r.priority}) ${r.text}`).join("\n")
        : "(none)",
    },
    job_description: { id: "job-description", text: i.jobDescription || "(none)" },
  }),
};

export type ScreenCounts = {
  drafted: number;
  kept: number;
  droppedUnsourced: number;
  droppedDuplicate: number;
  droppedBlocked: number;
};

/**
 * Turn the model's draft into rubric competencies (Req 5.3). Requirement IDs must belong to the
 * role; job-description quotes must be found in the description, and their span is computed here.
 * A competency without one valid source, or repeating an earlier name, is dropped.
 */
export function groundDraft(
  draft: RubricDraftOutput,
  role: { requirementIds: ReadonlySet<string>; jobDescription: string },
): { competencies: CompetencyFields[]; droppedUnsourced: number; droppedDuplicate: number } {
  const seen = new Set<string>();
  const competencies: CompetencyFields[] = [];
  let droppedUnsourced = 0;
  let droppedDuplicate = 0;
  for (const c of draft.competencies) {
    const sources: CompetencySource[] = [];
    const keys = new Set<string>();
    for (const s of c.sources) {
      let src: CompetencySource | null = null;
      if (s.requirementId && role.requirementIds.has(s.requirementId)) {
        src = { kind: "requirement", requirementId: s.requirementId };
      } else if (s.jobDescriptionQuote) {
        const at = locateQuote(role.jobDescription, s.jobDescriptionQuote);
        if (at) src = { kind: "job_description", charStart: at.start, charEnd: at.end };
      }
      const key = src ? JSON.stringify(src) : "";
      if (src && !keys.has(key)) {
        keys.add(key);
        sources.push(src);
      }
    }
    if (sources.length === 0) {
      droppedUnsourced++;
      continue;
    }
    const name = c.name.trim();
    if (seen.has(name.toLowerCase())) {
      droppedDuplicate++;
      continue;
    }
    seen.add(name.toLowerCase());
    competencies.push({
      name,
      description: c.description.trim(),
      indicators: c.indicators.map((i) => i.trim()).filter(Boolean),
      anchors: {
        below: c.anchors.below.trim(),
        partially_meets: c.anchors.partially_meets.trim(),
        meets: c.anchors.meets.trim(),
        exceeds: c.anchors.exceeds.trim(),
      },
      defaultWeight: c.defaultWeight,
      sources,
    });
  }
  return { competencies: competencies.slice(0, 20), droppedUnsourced, droppedDuplicate };
}

/** What the safety layer sees for one competency: every word that would reach an interviewer. */
export const competencyText = (c: CompetencyFields) =>
  [c.name, c.description, ...c.indicators, ...Object.values(c.anchors)].filter(Boolean).join(". ");

const State = Annotation.Root({
  roleId: Annotation<string>(),
  role: Annotation<DrafterInput>(),
  requirementIds: Annotation<string[]>(),
  /** ADR-029: anchors and descriptions in the role's interview language. */
  language: Annotation<string>(),
  draft: Annotation<RubricDraftOutput>(),
  competencies: Annotation<CompetencyFields[]>(),
  counts: Annotation<ScreenCounts>(),
});
type S = typeof State.State;

export function rubricDraftWorkflow(deps: {
  executor: AgentExecutor;
  safety: SafetyFilter;
}): WorkflowDefinition<{ roleId: string }> {
  return {
    ...WORKFLOW_SPECS["rubric.draft"],
    build(runtime, checkpointer) {
      return new StateGraph(State)
        .addNode("load", async (s: S): Promise<Partial<S>> => {
          return runtime.withScope(async (scope) => {
            const role = await getRole(scope, s.roleId);
            if (!role) throw new WorkflowError("ROLE_NOT_FOUND");
            const requirements = await listRequirements(scope, s.roleId);
            if (!role.description.trim() && requirements.length === 0)
              throw new WorkflowError("ROLE_HAS_NO_CONTENT");
            return {
              role: {
                roleTitle: role.title,
                seniority: role.seniority ?? "",
                requirements: requirements.map((r) => ({
                  id: r.id,
                  priority: r.priority === "must" ? "must-have" : "nice-to-have",
                  text: r.text,
                })),
                jobDescription: role.description,
              },
              requirementIds: requirements.map((r) => r.id),
              language: role.interviewLanguage,
            };
          });
        })
        .addNode("propose", async (s: S): Promise<Partial<S>> => {
          const res = await deps.executor.run<RubricDraftOutput>(RUBRIC_DRAFTER.id, s.role, {
            ...runtime.agentContext,
            language: s.language,
          });
          return { draft: res.output };
        })
        .addNode("screen", async (s: S): Promise<Partial<S>> => {
          const grounded = groundDraft(s.draft, {
            requirementIds: new Set(s.requirementIds),
            jobDescription: s.role.jobDescription,
          });
          // Report context: also catches personality, "culture fit", tone of voice, hesitation (Req 5.2).
          const { verdicts, counts } = await deps.safety.check(
            grounded.competencies.map(competencyText),
            "report",
            {
              workspace: runtime.workspace,
              workflowRunId: runtime.runId,
              budget: runtime.budget,
              signal: runtime.signal,
            },
          );
          const kept = grounded.competencies.filter((_, i) => verdicts[i]!.allowed);
          if (kept.length === 0) {
            throw new WorkflowError(
              counts.failedClosed > 0 ? "SAFETY_CHECK_UNAVAILABLE" : "RUBRIC_DRAFT_EMPTY",
            );
          }
          return {
            competencies: kept,
            counts: {
              drafted: s.draft.competencies.length,
              kept: kept.length,
              droppedUnsourced: grounded.droppedUnsourced,
              droppedDuplicate: grounded.droppedDuplicate,
              droppedBlocked: grounded.competencies.length - kept.length,
            },
          };
        })
        .addNode("save", async (s: S): Promise<Partial<S>> => {
          const createdBy = runtime.workspace.userId;
          if (!createdBy) throw new WorkflowError("REQUESTER_MISSING");
          await runtime.withScope(async (scope) => {
            await lockRubricVersions(scope, s.roleId);
            const [latest] = await listRubricVersions(scope, s.roleId);
            // Someone started a draft meanwhile: never overwrite a person's work.
            if (latest && latest.status === "draft" && !latest.lockedAt)
              throw new WorkflowError("RUBRIC_DRAFT_EXISTS");
            const version = await insertRubricVersion(scope, {
              roleId: s.roleId,
              createdBy,
              origin: "ai",
            });
            await replaceCompetencies(scope, version.id, s.competencies);
            await recordAudit(scope, {
              action: "rubric.ai_drafted",
              resourceType: "rubric_version",
              resourceId: version.id,
              metadata: {
                roleId: s.roleId,
                version: version.version,
                workflowRunId: runtime.runId,
                ...s.counts,
              },
            });
          });
          return {};
        })
        .addEdge(START, "load")
        .addEdge("load", "propose")
        .addEdge("propose", "screen")
        .addEdge("screen", "save")
        .addEdge("save", END)
        .compile({ checkpointer });
    },
  };
}
