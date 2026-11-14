/**
 * Typed AI errors (spec 02 design, "Error codes"). Messages are safe to log and show: they never
 * contain prompts, model output, candidate content or provider error text (which can echo input).
 */
export const AI_ERROR_CODES = [
  "BUDGET_EXCEEDED",
  "AI_OUTPUT_INVALID",
  "AI_PROVIDER_UNAVAILABLE",
  "AI_TIMEOUT",
  "AGENT_ITERATION_LIMIT",
  "TOOL_NOT_ALLOWED",
  "TOOL_INPUT_INVALID",
  "SAFETY_BLOCKED",
  "GROUNDING_FAILED",
  "RUN_CANCELLED",
  "CONCURRENCY_LIMIT",
  "PROMPT_INVALID",
  "REGISTRY_INVALID",
  "AGENT_INPUT_INVALID",
  "AGENT_NOT_ALLOWED",
  "WORKFLOW_INPUT_INVALID",
  "WORKFLOW_NOT_FOUND",
  "WORKFLOW_FAILED",
  "RUN_NOT_RESUMABLE",
] as const;
export type AiErrorCode = (typeof AI_ERROR_CODES)[number];

export class AiError extends Error {
  constructor(
    readonly code: AiErrorCode,
    message: string,
    readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = "AiError";
  }
}

export function isAiError(e: unknown, code?: AiErrorCode): e is AiError {
  return e instanceof AiError && (code === undefined || e.code === code);
}
