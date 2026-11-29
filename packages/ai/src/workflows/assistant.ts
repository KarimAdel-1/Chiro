import {
  applicationCountsByStage,
  confirmedScoresForApplications,
  getCandidate,
  latestProfile,
  listApplicationsForCandidate,
  listCandidateRows,
  listReports,
  listRoles,
  listStages,
  type RoleVisibility,
  type Scope,
  type WorkspaceContext,
} from "@ii/database";
import type { Role } from "@ii/shared";
import { CandidateProfileData } from "@ii/validation";
import { z } from "zod";
import { isAiError } from "../errors";
import type { AgentExecutor } from "../runtime/executor";
import type { AgentDefinition } from "../registry/agents";
import type { AnyToolDefinition } from "../registry/tools";
import type {
  AnyWorkflowDefinition,
  LiveGraph,
  WorkflowRunner,
  WorkflowRuntime,
} from "../runtime/runner";

/**
 * Ask Copilot (ADR-034): a recruiting assistant grounded in the workspace's own data. It answers
 * with read-only tools (find candidates, a candidate's details, the pipeline, the roles), each
 * limited to what the asking person may see: their role's permissions, the roles they're
 * assigned to, the reports they may read. It never ranks or recommends hiring anyone; for a
 * comparison it lays the evidence side by side. It can propose a stage move, which the person
 * confirms in the app (the move itself goes through the normal API, with its checks).
 */

export const ASSISTANT = { id: "assistant.chat", version: 2 } as const;
export const ASSISTANT_BUDGET_USD = 0.25;

/** What the asking person may see, decided by the web app before the run. */
export type AssistantVisibility = {
  /** Role IDs (null: every role). */
  roles: RoleVisibility;
  /** Which interview reports they may read. */
  reports:
    | { kind: "all" }
    | { kind: "participant"; userId: string }
    | { kind: "roles"; roleIds: string[] };
  reportsApprovedOnly: boolean;
};

const MAX_ROWS = 20;

const skillsOf = (data: unknown) => {
  const p = CandidateProfileData.safeParse(data);
  if (!p.success)
    return {
      headline: null as string | null,
      skills: [] as string[],
      titles: [] as string[],
      summary: null as string | null,
    };
  return {
    headline: p.data.headline?.text ?? null,
    summary: p.data.summary?.text.slice(0, 600) ?? null,
    skills: p.data.skills.map((s) => s.text).slice(0, 40),
    titles: p.data.experience
      .slice(0, 6)
      .map(
        (e) =>
          `${e.title.text} at ${e.company.text}${e.start ? ` (${e.start}–${e.end ?? ""})` : ""}`,
      ),
  };
};

const FindInput = z.object({
  text: z.string().max(100).nullable().describe("Name or role title to search for, or null."),
  roleId: z.string().nullable().describe("Only this role (an id from list_roles), or null."),
  stageKey: z.string().nullable().describe("Only this pipeline stage key, or null."),
  skills: z
    .array(z.string().max(60))
    .max(8)
    .describe("Skills or tools the CV must mention (all of them), e.g. ['React', 'TypeScript']."),
  minScore: z.number().min(0).max(100).nullable().describe("Lowest confirmed score, or null."),
});

/** The tools, bound to what this person may see. */
export function assistantTools(v: AssistantVisibility): AnyToolDefinition[] {
  const find: AnyToolDefinition = {
    id: "assistant.find_candidates",
    description:
      "Find candidates (one row per application) by name or role title, role, stage, CV skills and confirmed score. Returns at most 20, with their role, stage, confirmed score and main skills.",
    input: FindInput,
    output: z.object({ total: z.number(), candidates: z.array(z.unknown()) }),
    permission: "candidates.read",
    timeoutMs: 15_000,
    sideEffects: false,
    run: async (i: z.infer<typeof FindInput>, { scope }) => {
      const { rows } = await listCandidateRows(scope, {
        visibleIds: v.roles,
        q: i.text ?? undefined,
        roleId: i.roleId ?? undefined,
        stageKey: i.stageKey ?? undefined,
        limit: 300,
        offset: 0,
      });
      const apps = rows.filter((r) => r.applicationId);
      const scores = await confirmedScoresForApplications(
        scope,
        apps.map((r) => r.applicationId!),
      );
      const want = i.skills.map((s) => s.toLowerCase());
      const out = [];
      const profiles = new Map<string, ReturnType<typeof skillsOf>>();
      for (const r of rows) {
        const score = r.applicationId ? (scores.get(r.applicationId)?.score ?? null) : null;
        if (i.minScore !== null && (score === null || score < i.minScore)) continue;
        if (!profiles.has(r.candidateId))
          profiles.set(r.candidateId, skillsOf((await latestProfile(scope, r.candidateId))?.data));
        const p = profiles.get(r.candidateId)!;
        if (want.length) {
          const hay = [...p.skills, p.headline ?? "", ...p.titles].join(" ").toLowerCase();
          if (!want.every((w) => hay.includes(w))) continue;
        }
        out.push({
          candidateId: r.candidateId,
          applicationId: r.applicationId,
          name: r.fullName,
          role: r.roleTitle,
          stage: r.stageLabel,
          stageKey: r.stageKey,
          daysInStage: r.stageChangedAt
            ? Math.floor((Date.now() - r.stageChangedAt.getTime()) / 86_400_000)
            : null,
          confirmedScore: score,
          headline: p.headline,
          skills: p.skills.slice(0, 10),
        });
      }
      return { total: out.length, candidates: out.slice(0, MAX_ROWS) };
    },
  };

  const DetailsInput = z.object({ candidateId: z.string() });
  const details: AnyToolDefinition = {
    id: "assistant.candidate_details",
    description:
      "One candidate's CV profile (headline, summary, skills, experience), applications with stage and confirmed score, and the summaries of interview reports this person may read.",
    input: DetailsInput,
    output: z.unknown(),
    permission: "candidates.read",
    timeoutMs: 15_000,
    sideEffects: false,
    run: async (i: z.infer<typeof DetailsInput>, { scope }) => {
      if (!z.uuid().safeParse(i.candidateId).success) return { found: false };
      const c = await getCandidate(scope, i.candidateId, v.roles);
      if (!c) return { found: false };
      const apps = await listApplicationsForCandidate(scope, c.id, v.roles);
      const scores = await confirmedScoresForApplications(
        scope,
        apps.map((a) => a.id),
      );
      const reports = (
        await listReports(scope, v.reports, { approvedOnly: v.reportsApprovedOnly, limit: 200 })
      )
        .filter((r) => r.candidateId === c.id)
        .slice(0, 4);
      return {
        found: true,
        candidateId: c.id,
        name: c.fullName,
        location: c.location,
        availability: c.availability,
        profile: skillsOf((await latestProfile(scope, c.id))?.data),
        applications: apps.map((a) => ({
          applicationId: a.id,
          role: a.roleTitle ?? null,
          stage: a.stageLabel ?? null,
          confirmedScore: scores.get(a.id)?.score ?? null,
          coverage: scores.get(a.id)?.coverage ?? null,
        })),
        reports: reports.map((r) => ({
          role: r.roleTitle,
          status: r.reportStatus,
          summary: r.summary.slice(0, 900),
          confirmedScore: r.confirmedScore,
        })),
      };
    },
  };

  const pipeline: AnyToolDefinition = {
    id: "assistant.pipeline_overview",
    description:
      "The pipeline: each stage with its key and how many applications are in it, and each visible role with its status.",
    input: z.object({}),
    output: z.unknown(),
    permission: "roles.read",
    timeoutMs: 15_000,
    sideEffects: false,
    run: async (_i: object, { scope }) => {
      const stages = await listStages(scope);
      const counts = await applicationCountsByStage(scope, v.roles);
      const roles = await listRoles(scope, { visibleIds: v.roles });
      return {
        stages: stages.map((s) => ({
          key: s.key,
          label: s.label,
          kind: s.kind,
          applications: counts.get(s.key) ?? 0,
        })),
        roles: roles.map((r) => ({ roleId: r.id, title: r.title, status: r.status, team: r.team })),
      };
    },
  };

  return [find, details, pipeline];
}

/* ------------------------------------------------------------------------------------ agent */

export const AssistantInput = z.object({
  today: z.string(),
  conversation: z.string().max(24_000),
});
export type AssistantInput = z.infer<typeof AssistantInput>;

export const AssistantOutput = z.object({
  answer: z.string().max(4_000),
  candidates: z
    .array(
      z.object({ candidateId: z.string(), name: z.string().max(120), note: z.string().max(160) }),
    )
    .max(12),
  actions: z
    .array(
      z.object({
        kind: z.literal("move_stage"),
        applicationId: z.string(),
        candidateName: z.string().max(120),
        toStageKey: z.string().max(40),
        reason: z.string().max(200),
      }),
    )
    .max(3),
});
export type AssistantOutput = z.infer<typeof AssistantOutput>;

export const assistantAgent: AgentDefinition<AssistantInput, AssistantOutput> = {
  ...ASSISTANT,
  description: "Ask Copilot: answers recruiting questions from the workspace's data with tools.",
  tier: "balanced",
  prompt: { id: "assistant.chat", version: 2 },
  input: AssistantInput,
  output: AssistantOutput,
  tools: [
    "assistant.find_candidates",
    "assistant.candidate_details",
    "assistant.pipeline_overview",
  ],
  maxIterations: 6,
  budget: { maxInputTokens: 40_000, maxOutputTokens: 2_500, maxCostUsd: 0.2 },
  timeoutMs: 45_000,
  retry: { maxAttempts: 2 },
  permissions: ["candidates.read"],
  promptVariables: (i) => ({
    today: i.today,
    conversation: { id: "conversation", text: i.conversation },
  }),
};

function assistantGraph(executor: AgentExecutor) {
  return (rt: WorkflowRuntime): LiveGraph => ({
    invoke: async (raw, config) => {
      const { input, budget } = raw as { input: AssistantInput; budget: never };
      const res = await executor.run<AssistantOutput>(assistantAgent.id, input, {
        ...rt.agentContext,
        budget,
        signal: config.signal ?? rt.signal,
      });
      return res.output;
    },
  });
}

export function assistantWorkflow(executor: AgentExecutor): AnyWorkflowDefinition {
  return {
    type: "assistant.chat",
    mode: "live",
    input: z.strictObject({ question: z.string().max(80) }),
    budgetUsd: ASSISTANT_BUDGET_USD,
    maxConcurrency: 1,
    buildLive: assistantGraph(executor),
  };
}

export type AssistantMessage = { from: "you" | "copilot"; text: string };

export type AskResult =
  { ok: true; output: AssistantOutput; costUsd: number } | { ok: false; code: string };

/** One question: a short live run (budget and workspace limits), the agent with its tools. */
export async function askAssistant(
  runner: WorkflowRunner,
  workspace: WorkspaceContext,
  role: Role,
  messages: AssistantMessage[],
  requestId: string,
): Promise<AskResult> {
  const last = messages.at(-1)?.text ?? "";
  const conversation = messages
    .slice(-10)
    .map((m) => `${m.from === "you" ? "Recruiter" : "Copilot"}: ${m.text.slice(0, 3_000)}`)
    .join("\n\n");
  let run;
  try {
    run = await runner.startLive(
      workspace,
      "assistant.chat",
      { question: last.slice(0, 80) },
      { idempotencyKey: `assistant:${requestId}`, role },
    );
  } catch (err) {
    if (isAiError(err)) return { ok: false, code: err.code };
    throw err;
  }
  try {
    const output = (await run.invoke(
      { today: new Date().toISOString().slice(0, 10), conversation } satisfies AssistantInput,
      AbortSignal.timeout(90_000),
      ASSISTANT_BUDGET_USD,
    )) as AssistantOutput;
    const { actualCostUsd } = await run.finish("succeeded");
    return { ok: true, output, costUsd: actualCostUsd };
  } catch (err) {
    await run.finish("failed", isAiError(err) ? err.code : "error").catch(() => undefined);
    if (isAiError(err)) return { ok: false, code: err.code };
    throw err;
  }
}

/** Re-exported for the web app's scope type in tool tests. */
export type { Scope };
