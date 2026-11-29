/**
 * `@ii/ai/assistant` (ADR-034): Ask Copilot for the web app's API route, loaded only there
 * (lazily), so the rest of the web app never loads the gateway. One process-wide gateway and
 * prompt registry; tools, executor and runner per question, bound to what the asker may see.
 */
import type { Database, WorkspaceContext } from "@ii/database";
import type { Role } from "@ii/shared";
import { loadModelConfig } from "./config/models";
import { AiGateway } from "./gateway/gateway";
import { DbUsageLedger } from "./gateway/ledger";
import { ModelRouter } from "./gateway/router";
import { OpenAiProvider } from "./providers/openai";
import { AgentRegistry } from "./registry/agents";
import { loadPromptRegistry, type PromptRegistry } from "./registry/prompts";
import { ToolRegistry } from "./registry/tools";
import { AgentExecutor } from "./runtime/executor";
import { WorkflowRunner } from "./runtime/runner";
import { DEFAULT_AI_LIMITS } from "./workflows/specs";
import {
  askAssistant,
  assistantAgent,
  assistantTools,
  assistantWorkflow,
  type AskResult,
  type AssistantMessage,
  type AssistantVisibility,
} from "./workflows/assistant";

export type {
  AskResult,
  AssistantMessage,
  AssistantOutput,
  AssistantVisibility,
} from "./workflows/assistant";

let shared: { gateway: AiGateway; prompts: PromptRegistry } | null = null;

function base(db: Database, env: Record<string, string | undefined>, promptsDir: string) {
  if (!shared) {
    if (!env.OPENAI_API_KEY) throw new Error("AI is not configured.");
    shared = {
      gateway: new AiGateway({
        provider: new OpenAiProvider({ apiKey: env.OPENAI_API_KEY }),
        router: new ModelRouter(loadModelConfig(env)),
        ledger: new DbUsageLedger(db),
      }),
      prompts: loadPromptRegistry(promptsDir),
    };
  }
  return shared;
}

/** Answer one question in a conversation, with the asker's permissions and visibility. */
export async function ask(opts: {
  db: Database;
  env: Record<string, string | undefined>;
  promptsDir: string;
  workspace: WorkspaceContext;
  role: Role;
  visibility: AssistantVisibility;
  messages: AssistantMessage[];
  requestId: string;
}): Promise<AskResult> {
  const { gateway, prompts } = base(opts.db, opts.env, opts.promptsDir);
  const tools = new ToolRegistry(assistantTools(opts.visibility));
  const agents = new AgentRegistry([assistantAgent], { prompts, tools });
  const executor = new AgentExecutor({ gateway, agents, prompts, tools });
  const runner = new WorkflowRunner({
    db: opts.db,
    workflows: [assistantWorkflow(executor)],
    enqueue: async () => {
      throw new Error("The assistant runs live only.");
    },
    defaultLimits: DEFAULT_AI_LIMITS,
  });
  return askAssistant(runner, opts.workspace, opts.role, opts.messages, opts.requestId);
}
