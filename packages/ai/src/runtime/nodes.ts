import { isGraphInterrupt } from "@langchain/langgraph";
import { isAiError } from "../errors";

/**
 * Helpers for graph nodes (spec 02 Req 7.7–7.8, design.md "Workflow runner").
 */

/**
 * A node's own failure with a safe, specific code (e.g. `RUBRIC_DRAFT_EXISTS`), recorded as the
 * run's `error_code` so the screen can say what happened. Not degraded by `withDegraded`.
 */
export class WorkflowError extends Error {
  constructor(readonly code: string) {
    if (!/^[A-Z][A-Z0-9_]{2,40}$/.test(code))
      throw new TypeError("workflow error codes are UPPER_SNAKE");
    super(code);
    this.name = "WorkflowError";
  }
}

/** Limits how many fan-out branches do their work at once (`maxConcurrency`). */
export class ConcurrencyLimiter {
  private active = 0;
  private readonly waiting: (() => void)[] = [];

  constructor(readonly max: number) {
    if (!Number.isInteger(max) || max < 1)
      throw new TypeError("maxConcurrency must be a positive integer");
  }

  async run<T>(fn: () => Promise<T>): Promise<T> {
    if (this.active >= this.max) await new Promise<void>((resolve) => this.waiting.push(resolve));
    this.active++;
    try {
      return await fn();
    } finally {
      this.active--;
      this.waiting.shift()?.();
    }
  }
}

/** Errors that must fail the run rather than degrade: invalid output, budget, cancellation, interrupts. */
function mustPropagate(err: unknown): boolean {
  if (isGraphInterrupt(err) || err instanceof WorkflowError) return true;
  return (
    isAiError(err) && ["AI_OUTPUT_INVALID", "BUDGET_EXCEEDED", "RUN_CANCELLED"].includes(err.code)
  );
}

/**
 * Wrap a node so that a failure for other reasons (provider down, timeout, tool failure, iteration
 * limit…) returns a clearly labelled degraded update instead of failing the whole run (Req 7.8),
 * e.g. "Not assessed: analysis failed". The degraded function gets only the error code.
 */
export function withDegraded<S, U>(
  node: (state: S) => Promise<U>,
  degraded: (errorCode: string) => U,
): (state: S) => Promise<U> {
  return async (state) => {
    try {
      return await node(state);
    } catch (err) {
      if (mustPropagate(err)) throw err;
      return degraded(isAiError(err) ? err.code : "WORKFLOW_FAILED");
    }
  };
}
