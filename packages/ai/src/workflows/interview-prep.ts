import {
  addPlanItems,
  advancePlanRevision,
  carryOverItems,
  getAnalysisPlan,
  getApplication,
  getRole,
  getDocument,
  getEffectivePolicy,
  getInterview,
  getPlanForInterview,
  latestProfile,
  listCompetencies,
  listPlanItems,
  listRequirements,
  loadPolicyRoleFacts,
  recordAudit,
  setPlanStartError,
  softDeletePlanItem,
  updatePlan,
  upsertAnalysisPlan,
  type InterviewPlanItem,
  type NewPlanItem,
  type Scope,
} from "@ii/database";
import { ANCHOR_LABELS, ANCHOR_LEVELS, PLAN_QUESTION_LIMIT, type AnchorLevel } from "@ii/shared";
import {
  CandidateProfileData,
  COVERAGE_LEVELS,
  PLAN_QUESTION_KINDS,
  PLAN_TARGET_TYPES,
  type CarryOverItem,
  type CoverageEntry,
  type PlanClaim,
  type PlanGap,
  type PlanGeneration,
  type PlanMode,
  type PlanQuestionKind,
  type ProfileFact,
  type SourceRef,
} from "@ii/validation";
import { Annotation, END, START, StateGraph } from "@langchain/langgraph";
import { z } from "zod";
import { isAiError } from "../errors";
import type { AgentDefinition } from "../registry/agents";
import type { AgentExecutor } from "../runtime/executor";
import { WorkflowError } from "../runtime/nodes";
import type { WorkflowDefinition, WorkflowRuntime } from "../runtime/runner";
import { normalise } from "../safety/blocklist";
import type { SafetyCheckContext } from "../safety/classifier";
import { mergePlanItems, type MergeExistingItem } from "./interview-prep-merge";
import { buildTemplateQuestions, type TemplateQuestion } from "./interview-prep-templates";
import {
  addDropped,
  applyPlanSafety,
  deriveGaps,
  emptyDropped,
  indexContext,
  prepareFacts,
  validateClaims,
  validateCoverage,
  validatePlanDraft,
  validateQuestions,
  type Dropped,
  type PlanDraft,
  type PlannerCompetency,
  type PlannerContext,
  type PlannerFact,
  type PlannerRequirement,
  type RawClaim,
  type RawCoverage,
  type RawKeyPoint,
  type RawQuestion,
  type SafetyChecker,
} from "./interview-prep-validate";
import { WORKFLOW_SPECS } from "./specs";

/**
 * The prep workflows (spec 05 Req 4, 5, 6, 8, 9, 11.2, 16; design "Prep workflows"):
 *
 * `interview.prep`: load (code, Scope) → coverage and claims (agent) → carry-over (code) →
 * questions (agent) → key points (agent) → validate (code) → one constrained repair (agent, only
 * failure codes) → safety (blocklist + classifier, fail closed) → templates (code) when the
 * classifier is down or nothing else is left → persist (code, one transaction, idempotent).
 *
 * `interview.cv_analysis`: load → coverage and claims → validate → safety → the application's
 * coverage-only analysis.
 *
 * The model does judgement only (coverage levels, which claims to probe, question wording, key
 * points). IDs, sources, limits, ordering, the merge with what people wrote and every write are
 * code. Neither workflow changes a stage, rates or compares candidates: the output schemas have
 * no field for a score, rating, verdict or ranking. Logs, traces and audit carry IDs and counts.
 */

/* ------------------------------------------------------------------------------- policy */

/** The company's planning policy (Req 16). Spec 03 wires the real loader (`hiring_policies`). */
export type PlanningPolicy = {
  /** The effective policy version, "<workspace>.<role>" (spec 03 D5). */
  version: string;
  /** Requirement IDs the policy treats as must-haves (instead of `job_requirements.priority`). */
  mustHaves: readonly string[];
  /** Custom rules in plain language, passed to the question writer as the company's own. */
  rules: readonly string[];
};
export type PolicyLoader = (scope: Scope, roleId: string) => Promise<PlanningPolicy | null>;

/** No policy: must-haves from the requirements (16.3). Tests use it; the default reads the DB. */
export const noPolicy: PolicyLoader = async () => null;

/**
 * The effective hiring policy of the role (spec 03 task 3.4): its must-haves and rules reach the
 * planner. Null while neither the workspace nor the role has saved a policy.
 */
export const dbPolicyLoader: PolicyLoader = async (scope, roleId) => {
  const facts = await loadPolicyRoleFacts(scope, roleId);
  const p = await getEffectivePolicy(scope, roleId, facts);
  if (p.version === "0.0") return null;
  return { version: p.version, mustHaves: p.mustHaves, rules: p.rules.map((r) => r.text) };
};

/* --------------------------------------------------------------------------- model shapes */

/**
 * A source as the model writes it: one flat shape (strict structured output handles it well),
 * turned into a `SourceRef` by code and then validated like any other (task 8).
 */
const ModelSource = z.object({
  kind: z.enum(["cv", "requirement", "competency", "plan_item"]),
  id: z.string().max(80),
  quote: z.string().max(600).nullable(),
  anchorLevel: z.enum(ANCHOR_LEVELS).nullable(),
});
type ModelSource = z.infer<typeof ModelSource>;

/** The `SourceRef`-shaped object for a model source; anything malformed fails validation later. */
export function toSourceRef(s: ModelSource): unknown {
  switch (s.kind) {
    case "cv":
      return { kind: "cv", factId: s.id, quote: s.quote ?? "" };
    case "requirement":
      return { kind: "requirement", requirementId: s.id };
    case "competency":
      return {
        kind: "competency",
        competencyId: s.id,
        ...(s.anchorLevel ? { anchorLevel: s.anchorLevel } : {}),
      };
    case "plan_item":
      return { kind: "plan_item", planItemId: s.id };
  }
}

export const CoverageOutput = z.object({
  coverage: z
    .array(
      z.object({
        requirementId: z.string().max(80),
        level: z.enum(COVERAGE_LEVELS),
        note: z.string().max(600),
        sources: z.array(ModelSource).max(5),
      }),
    )
    .max(40),
  claims: z.array(z.object({ factId: z.string().max(40), reason: z.string().max(400) })).max(10),
});
export type CoverageOutput = z.infer<typeof CoverageOutput>;

export const QuestionsOutput = z.object({
  questions: z
    .array(
      z.object({
        question: z.string().max(600),
        why: z.string().max(400),
        kind: z.enum(PLAN_QUESTION_KINDS),
        targetType: z.enum(PLAN_TARGET_TYPES),
        targetId: z.string().max(80),
        priority: z.number().int().min(1).max(3),
        sources: z.array(ModelSource).max(5),
      }),
    )
    .max(PLAN_QUESTION_LIMIT),
});
export type QuestionsOutput = z.infer<typeof QuestionsOutput>;

export const GuideOutput = z.object({
  guides: z
    .array(
      z.object({
        questionIndex: z.number().int().min(0).max(40),
        keyPoints: z
          .array(z.object({ text: z.string().max(400), sources: z.array(ModelSource).max(3) }))
          .max(6),
      }),
    )
    .max(PLAN_QUESTION_LIMIT),
});
export type GuideOutput = z.infer<typeof GuideOutput>;

/* ------------------------------------------------------------------------------- agents */

const Priority = z.enum(["must", "nice"]);

const CoverageInput = z.object({
  requirements: z.array(z.object({ id: z.string(), text: z.string(), priority: Priority })),
  facts: z.array(z.object({ id: z.string(), text: z.string(), quote: z.string() })),
});
type CoverageInput = z.infer<typeof CoverageInput>;

const WriterInput = z.object({
  needed: z.number().int().min(1).max(PLAN_QUESTION_LIMIT),
  technical: z.number().int().min(0).max(PLAN_QUESTION_LIMIT),
  /** Failure codes of the first attempt (repair mode); never content. */
  repair: z.array(z.string().regex(/^[A-Z_]{2,40}$/)).nullable(),
  rules: z.array(z.string()),
  requirements: z.array(
    z.object({
      id: z.string(),
      text: z.string(),
      priority: Priority,
      coverage: z.enum([...COVERAGE_LEVELS, "unknown"]),
    }),
  ),
  competencies: z.array(z.object({ id: z.string(), name: z.string(), description: z.string() })),
  coverage: z.array(
    z.object({
      requirementId: z.string(),
      level: z.enum(COVERAGE_LEVELS),
      note: z.string(),
      facts: z.array(z.object({ id: z.string(), quote: z.string() })),
    }),
  ),
  claims: z.array(z.object({ factId: z.string(), text: z.string(), reason: z.string() })),
  avoid: z.array(z.string()),
  carryOver: z.array(z.object({ id: z.string(), text: z.string() })),
});
type WriterInput = z.infer<typeof WriterInput>;

const GuideInput = z.object({
  questions: z.array(
    z.object({
      index: z.number().int().min(0),
      text: z.string(),
      targetType: z.enum(PLAN_TARGET_TYPES),
      targetId: z.string(),
      targetText: z.string(),
      anchors: z.record(z.string(), z.string()),
    }),
  ),
});
type GuideInput = z.infer<typeof GuideInput>;

const list = (lines: string[]) => (lines.length ? lines.join("\n") : "(none)");
const priorityLabel = (p: "must" | "nice") => (p === "must" ? "must-have" : "nice-to-have");

export const COVERAGE_ANALYST = { id: "interviews.coverage_analyst", version: 1 } as const;
export const QUESTION_WRITER = { id: "interviews.question_writer", version: 1 } as const;
export const ANSWER_GUIDE = { id: "interviews.answer_guide", version: 1 } as const;

export const coverageAnalystAgent: AgentDefinition<CoverageInput, CoverageOutput> = {
  ...COVERAGE_ANALYST,
  description: "CV coverage per requirement and claims to verify, citing the CV facts.",
  tier: "balanced",
  prompt: { id: "interview.prep.coverage", version: 1 },
  input: CoverageInput,
  output: CoverageOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 12_000, maxOutputTokens: 2_000, maxCostUsd: 0.1 },
  timeoutMs: 60_000,
  retry: { maxAttempts: 2 },
  // Scheduled runs have no user; the web routes check `plans.edit` or `interviews.manage` first.
  permissions: [],
  promptVariables: (i) => ({
    requirements: {
      id: "requirements",
      text: list(
        i.requirements.map((r) => `- req:${r.id} (${priorityLabel(r.priority)}) ${r.text}`),
      ),
    },
    profile_facts: {
      id: "profile-facts",
      text: list(
        i.facts.map((f) =>
          f.quote === f.text
            ? `- fact:${f.id} ${f.text}`
            : `- fact:${f.id} ${f.text} (CV: ${f.quote})`,
        ),
      ),
    },
  }),
};

/** The plain request line for the writer, built by code (counts and failure codes only). */
function writerRequest(i: WriterInput): string {
  const behavioural = i.needed - i.technical;
  const lines = [
    `Write ${i.needed} new question${i.needed === 1 ? "" : "s"}: ${i.technical} technical and ${behavioural} behavioural.`,
  ];
  if (i.repair) {
    lines.push(
      `This is a second attempt: questions of the first attempt were dropped (${i.repair.join(", ")}). Use only the IDs listed, copy CV quotes exactly from the facts, keep within the word limits, give every question a source, and don't repeat any question listed below.`,
    );
  }
  return lines.join("\n");
}

export const questionWriterAgent: AgentDefinition<WriterInput, QuestionsOutput> = {
  ...QUESTION_WRITER,
  description: "Interview questions with a why, a target and a kind, cited to their sources.",
  tier: "balanced",
  prompt: { id: "interview.prep.questions", version: 2 },
  input: WriterInput,
  output: QuestionsOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 10_000, maxOutputTokens: 2_500, maxCostUsd: 0.1 },
  timeoutMs: 60_000,
  retry: { maxAttempts: 2 },
  permissions: [],
  promptVariables: (i) => ({
    // The company's instructions of record (Req 16.2): trusted, first in the input so the
    // prefix stays stable per workspace; prompt variables can't go in the instructions.
    company_rules: list(i.rules.map((r) => `- ${r}`)),
    request: writerRequest(i),
    targets: {
      id: "targets",
      text: list([
        ...i.requirements.map(
          (r) =>
            `- req:${r.id} (${priorityLabel(r.priority)}; CV coverage: ${r.coverage === "none" ? "no evidence" : r.coverage}) ${r.text}`,
        ),
        ...i.competencies.map(
          (c) => `- comp:${c.id} ${c.name}${c.description ? `: ${c.description}` : ""}`,
        ),
      ]),
    },
    cv_evidence: {
      id: "cv-evidence",
      text: list([
        ...i.coverage.flatMap((c) => [
          `- req:${c.requirementId} ${c.level}: ${c.note}`,
          ...c.facts.map((f) => `  - fact:${f.id} ${f.quote}`),
        ]),
        ...i.claims.map((c) => `- claim to verify, fact:${c.factId} ${c.text} (why: ${c.reason})`),
      ]),
    },
    earlier_questions: {
      id: "earlier-questions",
      text: list([
        ...i.avoid.map((q) => `- in the plan: ${q}`),
        ...i.carryOver.map((c) => `- earlier round, not marked asked, item:${c.id} ${c.text}`),
      ]),
    },
  }),
};

export const answerGuideAgent: AgentDefinition<GuideInput, GuideOutput> = {
  ...ANSWER_GUIDE,
  description: "What a good answer includes: 3 to 4 key points per question, cited to its target.",
  tier: "fast",
  prompt: { id: "interview.prep.guide", version: 1 },
  input: GuideInput,
  output: GuideOutput,
  tools: [],
  maxIterations: 1,
  budget: { maxInputTokens: 8_000, maxOutputTokens: 2_500, maxCostUsd: 0.05 },
  timeoutMs: 45_000,
  retry: { maxAttempts: 2 },
  permissions: [],
  promptVariables: (i) => ({
    questions: {
      id: "questions",
      text: list(
        i.questions.flatMap((q) => [
          `- q:${q.index} target ${q.targetType === "requirement" ? "req" : "comp"}:${q.targetId} (${q.targetText}) question: ${q.text}`,
          ...Object.entries(q.anchors).map(
            ([level, text]) =>
              `  - anchor ${level} (${ANCHOR_LABELS[level as AnchorLevel] ?? level}): ${text}`,
          ),
        ]),
      ),
    },
  }),
};

export const PREP_AGENTS = [coverageAnalystAgent, questionWriterAgent, answerGuideAgent] as const;

/* ------------------------------------------------------------------------------ helpers */

type AgentUse = PlanGeneration["agents"][number];

/** Run an agent through the gateway; map invalid output and timeouts to the plan's codes. */
async function callAgent<O>(
  executor: AgentExecutor,
  agentId: string,
  input: unknown,
  runtime: WorkflowRuntime,
  /** ADR-029: the role's interview language, for the plan's questions, key points and notes. */
  language?: string,
): Promise<{ output: O; used: AgentUse }> {
  try {
    const res = await executor.run<O>(agentId, input, { ...runtime.agentContext, language });
    return {
      output: res.output,
      used: {
        id: res.agent.id,
        version: res.agent.version,
        prompt: res.prompt.id,
        promptVersion: res.prompt.version,
      },
    };
  } catch (err) {
    if (isAiError(err, "AI_OUTPUT_INVALID")) throw new WorkflowError("PREP_INVALID_OUTPUT");
    if (isAiError(err, "AI_TIMEOUT")) throw new WorkflowError("PREP_TIMEOUT");
    throw err;
  }
}

const addUse = (list: readonly AgentUse[], use: AgentUse): AgentUse[] =>
  list.some((u) => u.id === use.id && u.version === use.version) ? [...list] : [...list, use];

const safetyContext = (runtime: WorkflowRuntime): SafetyCheckContext => ({
  workspace: runtime.workspace,
  workflowRunId: runtime.runId,
  budget: runtime.budget,
  signal: runtime.signal,
});

type Competency = PlannerCompetency & { description: string };

type StoredItem = {
  id: string;
  origin: MergeExistingItem["origin"];
  kind: PlanQuestionKind;
  question: string;
  pinned: boolean;
  editedAt: string | null;
  deletedAt: string | null;
  normalisedText: string;
  targetId: string;
  sources: SourceRef[];
};

const toStored = (i: InterviewPlanItem): StoredItem => ({
  id: i.id,
  origin: i.origin,
  kind: i.kind,
  question: i.question,
  pinned: i.pinned,
  editedAt: i.editedAt?.toISOString() ?? null,
  deletedAt: i.deletedAt?.toISOString() ?? null,
  normalisedText: i.normalisedText,
  targetId: i.targetId,
  sources: i.sources,
});

/** Live items a run keeps: all of them in `more` mode, else those a person owns or touched. */
function keptLive(items: readonly StoredItem[], mode: PlanMode): StoredItem[] {
  return items.filter(
    (i) =>
      i.deletedAt === null &&
      (mode === "more" || i.pinned || i.editedAt !== null || i.origin !== "ai"),
  );
}

/** Requirements with the policy's must-haves applied (Req 16.1, 16.3). */
function withPolicy(
  requirements: readonly PlannerRequirement[],
  policy: PlanningPolicy | null,
): PlannerRequirement[] {
  if (!policy || policy.mustHaves.length === 0) return [...requirements];
  const must = new Set(policy.mustHaves);
  return requirements.map((r) => ({ ...r, priority: must.has(r.id) ? "must" : r.priority }));
}

/** Everything node 1 loads, in a checkpoint-friendly shape (no Maps, no Dates). */
type Loaded = {
  roleId: string;
  /** ADR-029. */
  language: string;
  planId: string;
  requirements: PlannerRequirement[];
  competencies: Competency[];
  facts: PlannerFact[];
  factsRemoved: number;
  /** Profile claims (Req 8.5 templates) left after the protected-fact filter. */
  profileClaims: ProfileFact[];
  cvText: string | null;
  profileId: string | null;
  noProfile: boolean;
  existing: StoredItem[];
  earlier: { id: string; fromInterviewId: string; question: string }[];
  policy: PlanningPolicy | null;
  /** `more` mode on the same profile: stored coverage, claims and gaps are reused. */
  reuse: boolean;
  stored: { coverage: CoverageEntry[]; claims: PlanClaim[]; gaps: PlanGap[] };
};

const plannerContext = (l: Loaded): PlannerContext => ({
  requirements: l.requirements,
  competencies: l.competencies,
  facts: l.facts,
  cvText: l.cvText,
  earlierPlanItemIds: l.earlier.map((e) => e.id),
});

/** The CV profile the planner may use: parsed, with its extracted text. */
async function loadProfile(scope: Scope, candidateId: string) {
  const profile = await latestProfile(scope, candidateId);
  const parsed = profile ? CandidateProfileData.safeParse(profile.data) : null;
  const doc = profile?.documentId ? await getDocument(scope, profile.documentId) : null;
  const cvText = doc?.extractedText ?? null;
  if (!profile || !parsed?.success || !cvText) return null;
  const { facts, removed } = prepareFacts(parsed.data);
  const ids = new Set(facts.map((f) => f.id));
  return {
    profileId: profile.id,
    cvText,
    facts,
    removed,
    claims: parsed.data.claims.filter((c) => ids.has(c.id)),
  };
}

const coverageInput = (l: Pick<Loaded, "requirements" | "facts">): CoverageInput => ({
  requirements: l.requirements.map((r) => ({ id: r.id, text: r.text, priority: r.priority })),
  facts: l.facts.flatMap((f) => (f.span ? [{ id: f.id, text: f.text, quote: f.span.quote }] : [])),
});

const toRawCoverage = (o: CoverageOutput): RawCoverage[] =>
  o.coverage.map((c) => ({ ...c, sources: c.sources.map(toSourceRef) }));

/* ------------------------------------------------------------------- interview.prep graph */

const State = Annotation.Root({
  interviewId: Annotation<string>(),
  applicationId: Annotation<string>(),
  mode: Annotation<PlanMode>(),
  questionCount: Annotation<number>(),
  mixTechnicalPct: Annotation<number>(),
  loaded: Annotation<Loaded>(),
  coverageRaw: Annotation<RawCoverage[]>(),
  claimsRaw: Annotation<RawClaim[]>(),
  carryOver: Annotation<CarryOverItem[]>(),
  questionsRaw: Annotation<RawQuestion[]>(),
  /** Key points per question, by normalised question text. */
  guides: Annotation<Record<string, RawKeyPoint[]>>(),
  repaired: Annotation<boolean>(),
  validated: Annotation<{ draft: PlanDraft; dropped: Dropped; mixOff: boolean }>(),
  safe: Annotation<{ draft: PlanDraft; blocked: number; classifierDown: boolean }>(),
  templates: Annotation<TemplateQuestion[]>(),
  agents: Annotation<AgentUse[]>(),
});
type S = typeof State.State;

/** Questions still needed after the items this run keeps, and how many of them technical. */
function needs(s: S): { needed: number; technical: number } {
  const kept = keptLive(s.loaded.existing, s.mode);
  const target = Math.min(s.questionCount, PLAN_QUESTION_LIMIT);
  const needed = Math.max(0, target - kept.length);
  const wantTechnical = Math.round((target * s.mixTechnicalPct) / 100);
  const keptTechnical = kept.filter((i) => i.kind === "technical").length;
  return { needed, technical: Math.min(needed, Math.max(0, wantTechnical - keptTechnical)) };
}

/** Texts a new question must not repeat: everything except the items this run may replace. */
function existingTexts(s: S): string[] {
  const kept = new Set(keptLive(s.loaded.existing, s.mode).map((i) => i.id));
  return s.loaded.existing
    .filter((i) => i.deletedAt !== null || kept.has(i.id))
    .map((i) => i.normalisedText);
}

/** The coverage the writer and templates work from: this run's, or the stored one. */
function coverageFor(s: S): CoverageEntry[] {
  if (s.loaded.reuse || s.loaded.noProfile) return s.loaded.stored.coverage;
  return s.validated?.draft.coverage ?? [];
}

export function interviewPrepWorkflow(deps: {
  executor: AgentExecutor;
  safety: SafetyChecker;
  loadPolicy?: PolicyLoader;
}): WorkflowDefinition<{
  interviewId: string;
  applicationId: string;
  mode: PlanMode;
  questionCount: number;
  mixTechnicalPct: number;
}> {
  const loadPolicy = deps.loadPolicy ?? dbPolicyLoader;
  return {
    ...WORKFLOW_SPECS["interview.prep"],
    build(runtime, checkpointer) {
      return new StateGraph(State)
        .addNode("load", async (s: S): Promise<Partial<S>> =>
          runtime.withScope(async (scope) => {
            const interview = await getInterview(scope, s.interviewId, { kind: "all" });
            if (!interview || interview.applicationId !== s.applicationId)
              throw new WorkflowError("PREP_NOT_FOUND");
            if (interview.status === "cancelled")
              throw new WorkflowError("PREP_INTERVIEW_CANCELLED");
            const plan = await getPlanForInterview(scope, s.interviewId);
            const application = await getApplication(scope, s.applicationId);
            if (!plan || !application) throw new WorkflowError("PREP_NOT_FOUND");
            const policy = await loadPolicy(scope, application.jobRoleId);
            const requirements = withPolicy(
              (await listRequirements(scope, application.jobRoleId)).map((r) => ({
                id: r.id,
                text: r.text,
                priority: r.priority,
              })),
              policy,
            );
            const competencies = (await listCompetencies(scope, [interview.rubricVersionId])).map(
              (c) => ({ id: c.id, name: c.name, description: c.description, anchors: c.anchors }),
            );
            if (requirements.length === 0 && competencies.length === 0)
              throw new WorkflowError("PREP_NO_INPUT");
            const profile = await loadProfile(scope, application.candidateId);
            const items = await listPlanItems(scope, plan.id, { includeDeleted: true });
            const earlier = await carryOverItems(scope, s.applicationId, s.interviewId);
            const reuse =
              s.mode === "more" &&
              plan.generatedAt !== null &&
              profile !== null &&
              plan.profileId === profile.profileId;
            return {
              loaded: {
                roleId: application.jobRoleId,
                language: (await getRole(scope, application.jobRoleId))?.interviewLanguage ?? "en",
                planId: plan.id,
                requirements,
                competencies,
                facts: profile?.facts ?? [],
                factsRemoved: profile?.removed ?? 0,
                profileClaims: profile?.claims ?? [],
                cvText: profile?.cvText ?? null,
                profileId: profile?.profileId ?? null,
                noProfile: profile === null,
                existing: items.map(toStored),
                earlier: earlier.map((e) => ({
                  id: e.item.id,
                  fromInterviewId: e.fromInterviewId,
                  question: e.item.question,
                })),
                policy,
                reuse,
                stored: { coverage: plan.coverage, claims: plan.claims, gaps: plan.gaps },
              },
              coverageRaw: [],
              claimsRaw: [],
              questionsRaw: [],
              guides: {},
              repaired: false,
              templates: [],
              agents: [],
            };
          }),
        )
        .addNode("coverage_claims", async (s: S): Promise<Partial<S>> => {
          const res = await callAgent<CoverageOutput>(
            deps.executor,
            COVERAGE_ANALYST.id,
            coverageInput(s.loaded),
            runtime,
            s.loaded.language,
          );
          return {
            coverageRaw: toRawCoverage(res.output),
            claimsRaw: res.output.claims,
            agents: addUse(s.agents, res.used),
          };
        })
        .addNode("carry_over", async (s: S): Promise<Partial<S>> => ({
          carryOver: s.loaded.earlier.map((e) => ({
            kind: "question_not_asked" as const,
            planItemId: e.id,
            fromInterviewId: e.fromInterviewId,
            sources: [{ kind: "plan_item" as const, planItemId: e.id }],
          })),
        }))
        .addNode("questions", async (s: S): Promise<Partial<S>> => {
          const { needed, technical } = needs(s);
          if (needed === 0) return {};
          const res = await callAgent<QuestionsOutput>(
            deps.executor,
            QUESTION_WRITER.id,
            writerInput(s, { needed, technical, repair: null }),
            runtime,
            s.loaded.language,
          );
          return {
            questionsRaw: res.output.questions.map((q) => ({
              ...q,
              sources: q.sources.map(toSourceRef),
            })),
            agents: addUse(s.agents, res.used),
          };
        })
        .addNode("answer_guide", async (s: S): Promise<Partial<S>> => {
          // Key points only for questions that pass the code checks and have none yet.
          const idx = indexContext(plannerContext(s.loaded));
          const valid = validateQuestions(s.questionsRaw, idx, {
            existingTexts: existingTexts(s),
          }).questions.filter((q) => !(q.normalisedText in s.guides));
          if (valid.length === 0) return {};
          const requirements = new Map(s.loaded.requirements.map((r) => [r.id, r]));
          const competencies = new Map(s.loaded.competencies.map((c) => [c.id, c]));
          const input: GuideInput = {
            questions: valid.map((q, index) => {
              const c = competencies.get(q.targetId);
              return {
                index,
                text: q.question,
                targetType: q.targetType,
                targetId: q.targetId,
                targetText:
                  q.targetType === "requirement"
                    ? (requirements.get(q.targetId)?.text ?? "")
                    : (c?.name ?? ""),
                anchors: q.targetType === "competency" && c ? { ...c.anchors } : {},
              };
            }),
          };
          let output: GuideOutput;
          let agents = s.agents;
          try {
            const res = await callAgent<GuideOutput>(
              deps.executor,
              ANSWER_GUIDE.id,
              input,
              runtime,
              s.loaded.language,
            );
            output = res.output;
            agents = addUse(agents, res.used);
          } catch (err) {
            // Key points are optional ("Key points unavailable", Req 9.2): a guide that fails
            // for any reason but budget or cancellation leaves the questions usable.
            if (isAiError(err, "BUDGET_EXCEEDED") || isAiError(err, "RUN_CANCELLED")) throw err;
            output = { guides: [] };
          }
          const guides = { ...s.guides };
          for (const q of valid) guides[q.normalisedText] = [];
          for (const g of output.guides) {
            const q = valid[g.questionIndex];
            if (!q) continue;
            guides[q.normalisedText] = g.keyPoints.map((k) => ({
              text: k.text,
              sources: k.sources.map(toSourceRef),
            }));
          }
          return { guides, agents };
        })
        .addNode("validate", async (s: S): Promise<Partial<S>> => {
          const idx = indexContext(plannerContext(s.loaded));
          const fresh = !s.loaded.reuse && !s.loaded.noProfile;
          const result = validatePlanDraft(
            {
              coverage: fresh ? s.coverageRaw : [],
              claims: fresh ? s.claimsRaw : [],
              questions: s.questionsRaw.map((q) => ({
                ...q,
                keyPoints: s.guides[normalise(q.question.trim())] ?? [],
              })),
            },
            idx,
            {
              questionCount: s.questionCount,
              mixTechnicalPct: s.mixTechnicalPct,
              keptKinds: keptLive(s.loaded.existing, s.mode).map((i) => i.kind),
              existingTexts: existingTexts(s),
            },
          );
          return {
            validated: { draft: result.draft, dropped: result.dropped, mixOff: result.mixOff },
          };
        })
        .addNode("repair", async (s: S): Promise<Partial<S>> => {
          const { needed, technical } = needs(s);
          const have = s.validated.draft.questions;
          const missing = Math.max(1, needed - have.length);
          const codes = Object.entries(s.validated.dropped)
            .filter(([, n]) => n > 0)
            .map(([code]) => code);
          if (s.validated.mixOff) codes.push("MIX_OFF");
          const haveTechnical = have.filter((q) => q.kind === "technical").length;
          const res = await callAgent<QuestionsOutput>(
            deps.executor,
            QUESTION_WRITER.id,
            writerInput(s, {
              needed: missing,
              technical: Math.min(missing, Math.max(0, technical - haveTechnical)),
              repair: codes.length ? codes : ["TOO_FEW"],
              avoidAlso: have.map((q) => q.question),
            }),
            runtime,
            s.loaded.language,
          );
          return {
            repaired: true,
            questionsRaw: [
              ...s.questionsRaw,
              ...res.output.questions.map((q) => ({ ...q, sources: q.sources.map(toSourceRef) })),
            ],
            agents: addUse(s.agents, res.used),
          };
        })
        .addNode("safety", async (s: S): Promise<Partial<S>> => {
          const fresh = !s.loaded.reuse && !s.loaded.noProfile;
          const draft = fresh
            ? s.validated.draft
            : { ...s.validated.draft, coverage: [], claims: [] };
          const safe = await applyPlanSafety(draft, deps.safety, safetyContext(runtime));
          return { safe };
        })
        .addNode("template", async (s: S): Promise<Partial<S>> => {
          const built = buildTemplateQuestions({
            requirements: s.loaded.requirements,
            coverage: s.safe.classifierDown ? s.loaded.stored.coverage : finalCoverage(s),
            claims: s.loaded.profileClaims,
            competencies: s.loaded.competencies.map((c) => ({ id: c.id, name: c.name })),
          });
          return { templates: built.questions };
        })
        .addNode("persist", async (s: S): Promise<Partial<S>> => {
          await runtime.withScope((scope) => persistPlan(scope, s, runtime));
          return {};
        })
        .addEdge(START, "load")
        .addConditionalEdges(
          "load",
          (s: S) =>
            s.loaded.noProfile || s.loaded.reuse || s.loaded.requirements.length === 0
              ? "carry_over"
              : "coverage_claims",
          ["coverage_claims", "carry_over"],
        )
        .addEdge("coverage_claims", "carry_over")
        .addEdge("carry_over", "questions")
        .addEdge("questions", "answer_guide")
        .addEdge("answer_guide", "validate")
        .addConditionalEdges(
          "validate",
          (s: S) => {
            const { needed } = needs(s);
            const short = s.validated.draft.questions.length < needed;
            return !s.repaired && needed > 0 && (short || s.validated.mixOff) ? "repair" : "safety";
          },
          ["repair", "safety"],
        )
        .addEdge("repair", "answer_guide")
        .addConditionalEdges(
          "safety",
          (s: S) =>
            s.safe.classifierDown || (needs(s).needed > 0 && s.safe.draft.questions.length === 0)
              ? "template"
              : "persist",
          ["template", "persist"],
        )
        .addEdge("template", "persist")
        .addEdge("persist", END)
        .compile({ checkpointer });
    },
  };
}

function writerInput(
  s: S,
  opts: { needed: number; technical: number; repair: string[] | null; avoidAlso?: string[] },
): WriterInput {
  const coverage = coverageFor(s.validated ? s : { ...s, validated: preValidated(s) });
  const levels = new Map(coverage.map((c) => [c.requirementId, c.level]));
  const claims = s.loaded.reuse
    ? s.loaded.stored.claims
    : s.loaded.noProfile
      ? []
      : validateClaims(s.claimsRaw, indexContext(plannerContext(s.loaded))).claims;
  const facts = new Map(s.loaded.facts.map((f) => [f.id, f]));
  const keptIds = new Set(keptLive(s.loaded.existing, s.mode).map((i) => i.id));
  return {
    needed: opts.needed,
    technical: opts.technical,
    repair: opts.repair,
    rules: [...(s.loaded.policy?.rules ?? [])],
    requirements: s.loaded.requirements.map((r) => ({
      ...r,
      coverage: s.loaded.noProfile ? "unknown" : (levels.get(r.id) ?? "unknown"),
    })),
    competencies: s.loaded.competencies.map((c) => ({
      id: c.id,
      name: c.name,
      description: c.description,
    })),
    coverage: coverage.map((c) => ({
      requirementId: c.requirementId,
      level: c.level,
      note: c.note,
      facts: c.sources.flatMap((src) =>
        src.kind === "cv" ? [{ id: src.factId, quote: src.quote }] : [],
      ),
    })),
    claims: claims.flatMap((c) => {
      const f = facts.get(c.factId);
      return f ? [{ factId: c.factId, text: f.text, reason: c.reason }] : [];
    }),
    avoid: [
      ...s.loaded.existing.filter((i) => keptIds.has(i.id)).map((i) => i.question),
      ...(opts.avoidAlso ?? []),
    ],
    carryOver: s.loaded.earlier.map((e) => ({ id: e.id, text: e.question })),
  };
}

/** Coverage validated from the model's raw output before node 6 (for the writer's context). */
function preValidated(s: S): S["validated"] {
  const idx = indexContext(plannerContext(s.loaded));
  return {
    draft: { coverage: validateCoverage(s.coverageRaw, idx).coverage, claims: [], questions: [] },
    dropped: emptyDropped(),
    mixOff: false,
  };
}

/** Coverage, claims and gaps the plan stores after this run. */
function finalContent(s: S): { coverage: CoverageEntry[]; claims: PlanClaim[]; gaps: PlanGap[] } {
  const l = s.loaded;
  if (l.noProfile) return { coverage: [], claims: [], gaps: [] };
  // Reused (`more` on the same profile), or the classifier was down: the stored content stays
  // (it passed the safety layer when it was written); nothing model-written from this run is kept.
  if (l.reuse || s.safe.classifierDown) return l.stored;
  const idx = indexContext(plannerContext(l));
  const coverage = s.safe.draft.coverage;
  return { coverage, claims: s.safe.draft.claims, gaps: deriveGaps(coverage, idx) };
}

const finalCoverage = (s: S) => finalContent(s).coverage;

const SOURCE_ORDER: Record<SourceRef["kind"], number> = {
  cv: 0,
  plan_item: 1,
  previous_report: 2,
  competency: 3,
  requirement: 4,
};

async function persistPlan(scope: Scope, s: S, runtime: WorkflowRuntime): Promise<void> {
  const plan = await getPlanForInterview(scope, s.interviewId, { forUpdate: true });
  if (!plan) throw new WorkflowError("PREP_NOT_FOUND");
  if (plan.generation?.workflowRunId === runtime.runId) return; // idempotent retry
  const existing = await listPlanItems(scope, plan.id, { includeDeleted: true });

  // The most specific evidence first (a CV fact before the requirement it supports): the merge
  // rule treats "same target and first source" as a repeat, and the first chip is what people see.
  const ai = (s.safe.classifierDown ? [] : s.safe.draft.questions).map((q) => ({
    ...q,
    sources: [...q.sources].sort((a, b) => SOURCE_ORDER[a.kind] - SOURCE_ORDER[b.kind]),
  }));
  type Incoming = NewPlanItem & { question: string; mustHave: boolean };
  const incoming: Incoming[] = [
    ...ai.map((q): Incoming => ({
      origin: "ai",
      kind: q.kind,
      aiQuestion: q.question,
      aiWhy: q.why,
      aiKeyPoints: q.keyPoints,
      question: q.question,
      why: q.why,
      keyPoints: q.keyPoints,
      targetType: q.targetType,
      targetId: q.targetId,
      sources: q.sources,
      priority: q.priority,
      normalisedText: q.normalisedText,
      mustHave: q.mustHave,
    })),
    ...s.templates.map((t): Incoming => ({
      origin: "template",
      kind: t.kind,
      question: t.question,
      why: t.why,
      keyPoints: t.keyPoints,
      targetType: t.targetType,
      targetId: t.targetId,
      sources: t.sources,
      priority: t.priority,
      normalisedText: t.normalisedText,
      mustHave: t.mustHave,
    })),
  ];
  const merged = mergePlanItems(existing, incoming, {
    mode: s.mode,
    questionCount: s.questionCount,
  });
  for (const id of merged.retire) await softDeletePlanItem(scope, plan.id, id);
  await addPlanItems(
    scope,
    plan.id,
    merged.add.map(({ mustHave: _mustHave, ...item }) => item),
  );

  const content = finalContent(s);
  const dropped = addDropped(s.validated.dropped, {
    ...emptyDropped(),
    BLOCKED: s.safe.blocked,
    DUPLICATE: merged.duplicates,
  });
  const generation: PlanGeneration = {
    origin: "ai",
    workflowRunId: runtime.runId,
    mode: s.mode,
    agents: s.agents,
    policyVersion: s.loaded.policy?.version ?? null,
    dropped,
    mixOff: s.validated.mixOff,
  };
  await updatePlan(scope, plan.id, {
    ...content,
    carryOver: s.carryOver,
    profileId: s.loaded.profileId,
    questionCount: Math.min(s.questionCount, PLAN_QUESTION_LIMIT),
    mixTechnicalPct: s.mixTechnicalPct,
    generation,
    generatedAt: new Date(),
  });
  await advancePlanRevision(scope, plan.id);
  if (plan.startErrorCode) await setPlanStartError(scope, plan.id, null);
  await recordAudit(scope, {
    action: "plan.generated",
    resourceType: "interview_plan",
    resourceId: plan.id,
    metadata: {
      interviewId: s.interviewId,
      workflowRunId: runtime.runId,
      mode: s.mode,
      added: merged.add.length,
      aiQuestions: merged.add.filter((i) => i.origin === "ai").length,
      templates: merged.add.filter((i) => i.origin === "template").length,
      retired: merged.retire.length,
      overLimit: merged.overLimit,
      coverageEntries: content.coverage.length,
      claims: content.claims.length,
      gaps: content.gaps.length,
      factsRemoved: s.loaded.factsRemoved,
      classifierDown: s.safe.classifierDown,
      mixOff: s.validated.mixOff,
      policyVersion: generation.policyVersion,
      ...dropped,
    },
  });
}

/* ------------------------------------------------------------ interview.cv_analysis graph */

const AnalysisState = Annotation.Root({
  applicationId: Annotation<string>(),
  loaded: Annotation<
    Pick<Loaded, "requirements" | "facts" | "cvText" | "profileId" | "factsRemoved"> & {
      policy: PlanningPolicy | null;
    }
  >(),
  output: Annotation<CoverageOutput>(),
  agents: Annotation<AgentUse[]>(),
  result: Annotation<{ coverage: CoverageEntry[]; claims: PlanClaim[]; dropped: Dropped }>(),
});
type A = typeof AnalysisState.State;

export function cvAnalysisWorkflow(deps: {
  executor: AgentExecutor;
  safety: SafetyChecker;
  loadPolicy?: PolicyLoader;
}): WorkflowDefinition<{ applicationId: string }> {
  const loadPolicy = deps.loadPolicy ?? dbPolicyLoader;
  return {
    ...WORKFLOW_SPECS["interview.cv_analysis"],
    build(runtime, checkpointer) {
      const ctx = (l: A["loaded"]): PlannerContext => ({
        requirements: l.requirements,
        competencies: [],
        facts: l.facts,
        cvText: l.cvText,
        earlierPlanItemIds: [],
      });
      return new StateGraph(AnalysisState)
        .addNode("load", async (s: A): Promise<Partial<A>> =>
          runtime.withScope(async (scope) => {
            const application = await getApplication(scope, s.applicationId);
            if (!application) throw new WorkflowError("PREP_NOT_FOUND");
            const policy = await loadPolicy(scope, application.jobRoleId);
            const requirements = withPolicy(
              (await listRequirements(scope, application.jobRoleId)).map((r) => ({
                id: r.id,
                text: r.text,
                priority: r.priority,
              })),
              policy,
            );
            // Coverage is per requirement: a role without requirements has nothing to compare.
            if (requirements.length === 0) throw new WorkflowError("PREP_NO_INPUT");
            const profile = await loadProfile(scope, application.candidateId);
            if (!profile) throw new WorkflowError("PREP_NO_PROFILE");
            return {
              loaded: {
                requirements,
                facts: profile.facts,
                cvText: profile.cvText,
                profileId: profile.profileId,
                factsRemoved: profile.removed,
                policy,
              },
              agents: [],
            };
          }),
        )
        .addNode("coverage_claims", async (s: A): Promise<Partial<A>> => {
          const res = await callAgent<CoverageOutput>(
            deps.executor,
            COVERAGE_ANALYST.id,
            coverageInput(s.loaded),
            runtime,
          );
          return { output: res.output, agents: addUse(s.agents, res.used) };
        })
        .addNode("validate_safety", async (s: A): Promise<Partial<A>> => {
          const idx = indexContext(ctx(s.loaded));
          const cov = validateCoverage(toRawCoverage(s.output), idx);
          const cl = validateClaims(s.output.claims, idx);
          const safe = await applyPlanSafety(
            { coverage: cov.coverage, claims: cl.claims, questions: [] },
            deps.safety,
            safetyContext(runtime),
          );
          // No templates here: keep the earlier analysis rather than store an empty one.
          if (safe.classifierDown) throw new WorkflowError("SAFETY_CHECK_UNAVAILABLE");
          return {
            result: {
              coverage: safe.draft.coverage,
              claims: safe.draft.claims,
              dropped: addDropped(cov.dropped, cl.dropped, {
                ...emptyDropped(),
                BLOCKED: safe.blocked,
              }),
            },
          };
        })
        .addNode("persist", async (s: A): Promise<Partial<A>> => {
          await runtime.withScope(async (scope) => {
            const current = await getAnalysisPlan(scope, s.applicationId);
            if (current?.generation?.workflowRunId === runtime.runId) return; // idempotent
            const gaps = deriveGaps(s.result.coverage, indexContext(ctx(s.loaded)));
            const plan = await upsertAnalysisPlan(scope, s.applicationId, {
              coverage: s.result.coverage,
              claims: s.result.claims,
              gaps,
              profileId: s.loaded.profileId,
              generation: {
                origin: "ai",
                workflowRunId: runtime.runId,
                mode: "generate",
                agents: s.agents,
                policyVersion: s.loaded.policy?.version ?? null,
                dropped: s.result.dropped,
                mixOff: false,
              },
              generatedAt: new Date(),
            });
            await recordAudit(scope, {
              action: "plan.generated",
              resourceType: "interview_plan",
              resourceId: plan.id,
              metadata: {
                applicationId: s.applicationId,
                workflowRunId: runtime.runId,
                analysisOnly: true,
                coverageEntries: s.result.coverage.length,
                claims: s.result.claims.length,
                gaps: gaps.length,
                factsRemoved: s.loaded.factsRemoved,
                ...s.result.dropped,
              },
            });
          });
          return {};
        })
        .addEdge(START, "load")
        .addEdge("load", "coverage_claims")
        .addEdge("coverage_claims", "validate_safety")
        .addEdge("validate_safety", "persist")
        .addEdge("persist", END)
        .compile({ checkpointer });
    },
  };
}
