import type { AiLimitValues, Database } from "@ii/database";
import type { ModelConfig } from "../config/models";
import { AiGateway, type SpeechDeps, type TranscriberDeps } from "../gateway/gateway";
import { DbUsageLedger } from "../gateway/ledger";
import { ModelRouter } from "../gateway/router";
import type { LlmProvider } from "../providers/types";
import { AgentRegistry } from "../registry/agents";
import { loadPromptRegistry, type PromptRegistry } from "../registry/prompts";
import { ToolRegistry } from "../registry/tools";
import { AgentExecutor } from "../runtime/executor";
import { WorkflowRunner, type EnqueueWorkflowJob } from "../runtime/runner";
import { SafetyFilter } from "../safety/classifier";
import { cvParseWorkflow, cvParserAgent } from "./cv-parse";
import { COPILOT_AGENTS, LIVE_CLASSIFIER_AGENT_ID } from "./copilot-agents";
import { cvOcrAgent, cvOcrWorkflow } from "./cv-ocr";
import { transcriptFinalWorkflow, transcriptTurnsAgent } from "./transcript-final";
import { CopilotEngine, copilotLiveWorkflow, practiceLiveWorkflow } from "./copilot-live";
import { practicePersonaWorkflow } from "./practice-persona";
import {
  cvAnalysisWorkflow,
  interviewPrepWorkflow,
  PREP_AGENTS,
  type PolicyLoader,
} from "./interview-prep";
import { rubricDraftWorkflow, rubricDrafterAgent } from "./rubric-draft";
import { ASSESSMENT_AGENTS } from "./assessment-agents";
import { assessmentWorkflow } from "./assessment";
import { comparisonWorkflow } from "./assessment-compare";
import { DEFAULT_AI_LIMITS } from "./specs";

/**
 * The AI runtime a worker process uses: gateway, registries, executor, safety filter and the
 * product workflows, wired once at startup (registries validate here, so a bad agent or prompt
 * stops the worker from starting, Req 4.2).
 */
export type AiRuntime = {
  gateway: AiGateway;
  prompts: PromptRegistry;
  agents: AgentRegistry;
  executor: AgentExecutor;
  safety: SafetyFilter;
  runner: WorkflowRunner;
  /** The live copilot (spec 06): suggestions, coverage, claims, terms, the practice candidate. */
  copilot: CopilotEngine;
};

export function createAiRuntime(opts: {
  db: Database;
  provider: LlmProvider;
  models: ModelConfig;
  enqueue: EnqueueWorkflowJob;
  promptsDir: string;
  prices?: ConstructorParameters<typeof ModelRouter>[1];
  defaultLimits?: AiLimitValues;
  cancelPollMs?: number;
  /** The planner's company-policy loader (Req 16); default none. Tests inject a fake one. */
  loadPolicy?: PolicyLoader;
  /** Text-to-speech for practice (spec 06); the realtime service passes it. */
  speech?: SpeechDeps;
  /** File transcription of recordings (ADR-032); the worker passes it. */
  transcriber?: TranscriberDeps;
  /** ADR-035: the provider tier for the worker's background calls (`LLM_BACKGROUND_SERVICE_TIER`). */
  backgroundServiceTier?: "flex";
  /** Provider tier for live calls (D27, `LLM_LIVE_SERVICE_TIER`). */
  liveServiceTier?: "priority" | "default";
}): AiRuntime {
  const prompts = loadPromptRegistry(opts.promptsDir);
  const tools = new ToolRegistry();
  const agents = new AgentRegistry(
    [
      rubricDrafterAgent,
      cvParserAgent,
      cvOcrAgent,
      transcriptTurnsAgent,
      ...PREP_AGENTS,
      ...COPILOT_AGENTS,
      ...ASSESSMENT_AGENTS,
    ],
    {
      prompts,
      tools,
    },
  );
  const gateway = new AiGateway({
    provider: opts.provider,
    router: new ModelRouter(opts.models, opts.prices),
    ledger: new DbUsageLedger(opts.db),
    ...(opts.speech ? { speech: opts.speech } : {}),
    ...(opts.transcriber ? { transcriber: opts.transcriber } : {}),
    ...(opts.backgroundServiceTier ? { backgroundServiceTier: opts.backgroundServiceTier } : {}),
  });
  const executor = new AgentExecutor({ gateway, agents, prompts, tools });
  const safety = new SafetyFilter({ gateway, prompts });
  // The live classifier (D27, D35): fast tier, no reasoning, one attempt, 2,000 ms, fail closed.
  const liveSafety = new SafetyFilter({
    gateway,
    prompts,
    timeoutMs: 2_000,
    live: {
      tier: "fast",
      serviceTier: opts.liveServiceTier ?? "priority",
      agentId: LIVE_CLASSIFIER_AGENT_ID,
    },
  });
  const copilot = new CopilotEngine({ gateway, prompts, safety: liveSafety });
  const runner = new WorkflowRunner({
    db: opts.db,
    workflows: [
      rubricDraftWorkflow({ executor, safety }),
      cvParseWorkflow({ executor }),
      // Spec 04 Req 15: the OCR fallback, a short live run per document (ADR-024).
      cvOcrWorkflow({ gateway, prompts }),
      // ADR-032: the final transcript from the recording, a short live run per session.
      transcriptFinalWorkflow({ gateway, prompts }),
      // Spec 05: the plan and the coverage-only analysis. No policy loader until spec 03 builds
      // `hiring_policies` (must-haves come from the requirements, Req 16.3).
      interviewPrepWorkflow({ executor, safety, loadPolicy: opts.loadPolicy }),
      cvAnalysisWorkflow({ executor, safety, loadPolicy: opts.loadPolicy }),
      // Spec 06: live runs in apps/realtime (D13); never executed as worker jobs.
      copilotLiveWorkflow(copilot),
      practiceLiveWorkflow(copilot),
      practicePersonaWorkflow({ executor, safety }),
      // Spec 03: the post-interview analysis.
      assessmentWorkflow({ executor, safety }),
      comparisonWorkflow({ executor, safety }),
    ],
    enqueue: opts.enqueue,
    defaultLimits: opts.defaultLimits ?? DEFAULT_AI_LIMITS,
    cancelPollMs: opts.cancelPollMs,
  });
  return { gateway, prompts, agents, executor, safety, runner, copilot };
}
