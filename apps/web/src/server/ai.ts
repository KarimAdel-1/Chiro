import "server-only";
import {
  AiError,
  DEFAULT_AI_LIMITS,
  isAiError,
  WORKFLOW_SPECS,
  WorkflowRunner,
} from "@ii/ai/start";
import { errors } from "@ii/shared";
import { aiConfigured } from "@ii/validation";
import { getDb } from "./db";
import { getEnv } from "./env";
import { enqueue } from "./jobs";

/**
 * The web app only **starts** AI workflows (spec 02 Req 7, ADR-004): the reservation, the run row
 * and the `ai.workflow.run` job are written in one transaction, and the worker does the model
 * calls. Long-running work never runs in a request handler (architecture.md).
 */

const globalForAi = globalThis as typeof globalThis & { __iiStarter?: WorkflowRunner };

/** AI features are on when the deployment has an OpenAI key and AI_DISABLED isn't set (the worker uses the same rule). */
export function aiEnabled(): boolean {
  return aiConfigured(getEnv());
}

export function getWorkflowStarter(): WorkflowRunner {
  globalForAi.__iiStarter ??= new WorkflowRunner({
    db: getDb(),
    workflows: Object.values(WORKFLOW_SPECS),
    enqueue: async (scope, payload) => {
      await enqueue(scope, "ai.workflow.run", payload);
    },
    defaultLimits: DEFAULT_AI_LIMITS,
  });
  return globalForAi.__iiStarter;
}

/** Budget and concurrency refusals become safe, actionable domain errors (Req 5.5). */
export function mapAiStartError(err: unknown): never {
  if (isAiError(err, "BUDGET_EXCEEDED")) throw errors.aiBudgetExceeded();
  if (isAiError(err, "CONCURRENCY_LIMIT")) throw errors.aiBusy();
  if (err instanceof AiError) throw errors.conflict("The AI task couldn't start. Try again.");
  throw err;
}
