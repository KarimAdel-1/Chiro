import type { AiLimitValues, Database } from "@ii/database";
import type { ModelConfig } from "../config/models";
import { AiGateway } from "../gateway/gateway";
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
import { rubricDraftWorkflow, rubricDrafterAgent } from "./rubric-draft";
import { DEFAULT_AI_LIMITS, WORKFLOW_SPECS } from "./specs";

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
}): AiRuntime {
  const prompts = loadPromptRegistry(opts.promptsDir);
  const tools = new ToolRegistry();
  const agents = new AgentRegistry([rubricDrafterAgent, cvParserAgent], { prompts, tools });
  const gateway = new AiGateway({
    provider: opts.provider,
    router: new ModelRouter(opts.models, opts.prices),
    ledger: new DbUsageLedger(opts.db),
  });
  const executor = new AgentExecutor({ gateway, agents, prompts, tools });
  const safety = new SafetyFilter({ gateway, prompts });
  const runner = new WorkflowRunner({
    db: opts.db,
    workflows: [
      rubricDraftWorkflow({ executor, safety }),
      cvParseWorkflow({ executor }),
      // Spec 05: registered so the worker can start their runs (`interview.prep.start`). Their
      // graphs come with spec 05 task 10; until then a run of either ends `failed` with
      // `WORKFLOW_UNAVAILABLE` (see WorkflowRunner.execute), and the plan stays usable by hand.
      WORKFLOW_SPECS["interview.prep"],
      WORKFLOW_SPECS["interview.cv_analysis"],
    ],
    enqueue: opts.enqueue,
    defaultLimits: opts.defaultLimits ?? DEFAULT_AI_LIMITS,
    cancelPollMs: opts.cancelPollMs,
  });
  return { gateway, prompts, agents, executor, safety, runner };
}
