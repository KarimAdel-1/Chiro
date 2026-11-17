import {
  countActiveWorkflowRuns,
  deleteWorkflowRun,
  findWorkflowRunByKey,
  finishWorkflowRun,
  getMembership,
  getWorkflowRun,
  insertWorkflowRun,
  lockAiLimits,
  requeueWorkflowRun,
  runLedgerCost,
  spendSince,
  takeResumeValue,
  updateWorkflowRunStatus,
  withWorkspace,
  type AiLimitValues,
  type Database,
  type Scope,
  type WorkflowRun,
  type WorkspaceContext,
  type WorkspaceAiLimits,
} from "@ii/database";
import type { Role } from "@ii/shared";
import { Command } from "@langchain/langgraph";
import type { BaseCheckpointSaver } from "@langchain/langgraph-checkpoint";
import type { ZodType } from "zod";
import { AiError, isAiError } from "../errors";
import { BudgetHandle } from "../gateway/budget";
import { microsToUsd, usdToMicros } from "../gateway/cost";
import { inSpan } from "../observability/tracing";
import { RlsCheckpointSaver } from "./checkpointer";
import type { AgentRunContext } from "./executor";
import { ConcurrencyLimiter, WorkflowError } from "./nodes";

/**
 * Workflow runner (spec 02 Req 2.3, 2.5, 7; design.md "Budgets" and "Workflow runner").
 *
 * - `start`: one transaction locks the workspace's limits row, returns the existing run for the
 *   same idempotency key, checks concurrency and daily/monthly spend (actual + reservations),
 *   inserts the run with its budget reserved and enqueues the worker job.
 * - `execute` (the worker job): runs the LangGraph graph with the RLS checkpointer, polling for
 *   cancellation. A retry after a crash continues from the last checkpoint.
 * - `resume`: re-queues a failed run (reserving what's left of its budget) or a run waiting for a
 *   person, with their answer.
 * - `cancel`: ends the run; a worker running it stops before its next model call.
 *
 * Workflow input must be IDs (it's stored as `input_ref`); graphs load content through tools.
 */

/** The parts of a compiled LangGraph graph the runner uses. */
export interface RunnableGraph {
  invoke(
    input: unknown,
    config: { configurable: { thread_id: string }; signal?: AbortSignal },
  ): Promise<unknown>;
  getState(config: { configurable: { thread_id: string } }): Promise<{
    config?: { configurable?: Record<string, unknown> };
    tasks: readonly { interrupts: readonly unknown[] }[];
  }>;
}

/** What a workflow's graph gets from the runner, by closure. */
export type WorkflowRuntime = {
  runId: string;
  workspace: WorkspaceContext;
  /** For AgentExecutor.run: workspace, acting user's role, the run's budget and signal. */
  agentContext: AgentRunContext;
  budget: BudgetHandle;
  signal: AbortSignal;
  withScope: <T>(fn: (scope: Scope) => Promise<T>) => Promise<T>;
  /** Wrap each fan-out branch's work: at most `maxConcurrency` run at once (Req 7.7). */
  limit: <T>(fn: () => Promise<T>) => Promise<T>;
};

export type WorkflowDefinition<I = unknown> = {
  type: string;
  input: ZodType<I>;
  /** The run's total cost budget, reserved against the workspace limits at start (Req 2.2–2.3). */
  budgetUsd: number;
  maxConcurrency: number;
  /**
   * Build the compiled graph for one execution, with this checkpointer. Omitted in processes
   * that only start runs (the web app), so they don't load prompts or graph code.
   */
  build?(runtime: WorkflowRuntime, checkpointer: BaseCheckpointSaver): RunnableGraph;
  /**
   * Keep checkpoints after the run ends (tests that inspect final state). By default they're
   * deleted when a run succeeds or is cancelled: they hold candidate content and are only needed
   * to resume.
   */
  retainCheckpoints?: boolean;
  /**
   * "live" (spec 06 D13): runs inside a long-lived process (`apps/realtime`), one `invoke` per
   * turn, no checkpointer, no worker job. Default "job".
   */
  mode?: "job" | "live";
  /** The graph of a live workflow, built once per session. Omitted where runs are only started. */
  buildLive?(runtime: WorkflowRuntime): LiveGraph;
};

/** A live workflow's graph: one call per turn; the turn's AbortSignal cancels it. */
export interface LiveGraph {
  invoke(
    input: unknown,
    config: { configurable: { thread_id: string }; signal?: AbortSignal },
  ): Promise<unknown>;
}

/** One live session's run (spec 06 design "Run model"). */
export interface LiveRun {
  readonly runId: string;
  readonly runtime: WorkflowRuntime;
  /** Run one turn with its own child budget. A newer turn aborts this one through `signal`. */
  invoke(turnInput: unknown, signal: AbortSignal, turnBudgetUsd?: number): Promise<unknown>;
  /**
   * End the run: final cost from the ledger, reservation released, checkpoints and the run row
   * deleted (D13: the durable state is in the session tables). Idempotent.
   */
  finish(
    status: "succeeded" | "cancelled" | "failed",
    code?: string,
  ): Promise<{ actualCostUsd: number }>;
}
// eslint-disable-next-line @typescript-eslint/no-explicit-any -- same reason as AnyToolDefinition
export type AnyWorkflowDefinition = WorkflowDefinition<any>;

export type EnqueueWorkflowJob = (
  scope: Scope,
  payload: { workspaceId: string; runId: string },
) => Promise<void>;

export type RunnerOptions = {
  db: Database;
  workflows: Iterable<AnyWorkflowDefinition>;
  enqueue: EnqueueWorkflowJob;
  /** Limits for workspaces without a `workspace_ai_limits` row. */
  defaultLimits: AiLimitValues;
  /** How often a running execution checks for cancellation. Default 1 s. */
  cancelPollMs?: number;
  now?: () => Date;
};

export type ExecuteResult = {
  status: WorkflowRun["status"] | "skipped";
  errorCode?: string | null;
};

const ACTIVE = ["queued", "running", "awaiting_human"] as const;

export class WorkflowRunner {
  private readonly workflows = new Map<string, AnyWorkflowDefinition>();
  private readonly now: () => Date;

  constructor(private readonly opts: RunnerOptions) {
    for (const w of opts.workflows) {
      if (this.workflows.has(w.type))
        throw new AiError("REGISTRY_INVALID", `workflow ${w.type} is defined twice`);
      if (!(w.budgetUsd > 0))
        throw new AiError("REGISTRY_INVALID", `workflow ${w.type}: budgetUsd must be positive`);
      new ConcurrencyLimiter(w.maxConcurrency); // validates
      this.workflows.set(w.type, w);
    }
    this.now = opts.now ?? (() => new Date());
  }

  private definition(type: string): AnyWorkflowDefinition {
    const w = this.workflows.get(type);
    if (!w) throw new AiError("WORKFLOW_NOT_FOUND", `unknown workflow ${type}`);
    return w;
  }

  /** Refuse unless the reservation fits the concurrency and spend limits (Req 2.3). */
  private async checkLimits(
    s: Scope,
    limits: WorkspaceAiLimits,
    reserveUsd: number,
    countsAsNewRun: boolean,
  ) {
    if (countsAsNewRun && (await countActiveWorkflowRuns(s)) >= limits.maxConcurrentRuns) {
      throw new AiError(
        "CONCURRENCY_LIMIT",
        "Too many AI workflows are running in this workspace.",
        {
          maxConcurrentRuns: limits.maxConcurrentRuns,
        },
      );
    }
    const now = this.now();
    const day = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
    const month = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
    const reserve = usdToMicros(reserveUsd);
    for (const [label, since, limit] of [
      ["daily", day, limits.dailyCostLimitUsd],
      ["monthly", month, limits.monthlyCostLimitUsd],
    ] as const) {
      if (usdToMicros(await spendSince(s, since)) + reserve > usdToMicros(limit)) {
        throw new AiError(
          "BUDGET_EXCEEDED",
          `The workspace's ${label} AI spend limit doesn't allow this workflow.`,
          {
            budget: `workspace ${label}`,
          },
        );
      }
    }
  }

  /**
   * Start (or re-attach to) a live run (spec 06 D13). Same transaction rules as `start`: the
   * limits row is locked, the idempotency key looked up, concurrency and spend checked, and the
   * run inserted with its budget reserved; but the run is `running` at once and no job is
   * enqueued. A running run with the same key is re-attached with its budget seeded from the
   * ledger; a finished one is refused (RUN_NOT_RESUMABLE).
   */
  async startLive(
    workspace: WorkspaceContext,
    type: string,
    rawInput: unknown,
    opts: { idempotencyKey: string; budgetUsd?: number; role?: Role | null },
  ): Promise<LiveRun> {
    const def = this.definition(type);
    if (def.mode !== "live")
      throw new AiError("REGISTRY_INVALID", `${type} is a job workflow; use start().`);
    const parsed = def.input.safeParse(rawInput);
    if (!parsed.success)
      throw new AiError("WORKFLOW_INPUT_INVALID", `Invalid input for workflow ${type}.`);
    const budgetUsd = Math.min(opts.budgetUsd ?? def.budgetUsd, def.budgetUsd);
    const { run, spentMicros } = await withWorkspace(this.opts.db, workspace, async (s) => {
      const limits = await lockAiLimits(s, this.opts.defaultLimits);
      const existing = await findWorkflowRunByKey(s, type, opts.idempotencyKey);
      if (existing) {
        if (existing.status !== "running")
          throw new AiError(
            "RUN_NOT_RESUMABLE",
            `A ${existing.status} live run can't be re-attached.`,
          );
        return { run: existing, spentMicros: usdToMicros(await runLedgerCost(s, existing.id)) };
      }
      await this.checkLimits(s, limits, budgetUsd, true);
      const created = await insertWorkflowRun(s, {
        type,
        idempotencyKey: opts.idempotencyKey,
        inputRef: parsed.data as Record<string, unknown>,
        budgetUsd,
        reservedCostUsd: budgetUsd,
        status: "running",
      });
      return { run: created, spentMicros: 0 };
    });

    const db = this.opts.db;
    const context: WorkspaceContext = {
      workspaceId: workspace.workspaceId,
      userId: workspace.userId,
    };
    const budget = new BudgetHandle(
      { maxCostMicros: usdToMicros(run.budgetUsd) },
      { costMicros: spentMicros },
      null,
      "live",
    );
    const controller = new AbortController();
    const limiter = new ConcurrencyLimiter(def.maxConcurrency);
    const runtime: WorkflowRuntime = {
      runId: run.id,
      workspace: context,
      budget,
      signal: controller.signal,
      withScope: (fn) => withWorkspace(db, context, fn),
      limit: (fn) => limiter.run(fn),
      agentContext: {
        workspace: context,
        role: opts.role ?? null,
        workflowRunId: run.id,
        budget,
        signal: controller.signal,
        withScope: (fn) => withWorkspace(db, context, fn),
      },
    };
    if (!def.buildLive)
      throw new AiError("REGISTRY_INVALID", `This process can't run the live workflow ${type}.`);
    const graph = def.buildLive(runtime);
    let finished: Promise<{ actualCostUsd: number }> | null = null;

    return {
      runId: run.id,
      runtime,
      invoke: async (turnInput, signal, turnBudgetUsd) => {
        if (controller.signal.aborted)
          throw new AiError("RUN_CANCELLED", "The live run has ended.");
        const turnBudget = budget.child(
          { maxCostMicros: usdToMicros(turnBudgetUsd ?? 0.05) },
          "turn",
        );
        const both = AbortSignal.any([signal, controller.signal]);
        return graph.invoke(
          { input: turnInput, budget: turnBudget },
          { configurable: { thread_id: run.id }, signal: both },
        );
      },
      finish: (status, code) => {
        finished ??= (async () => {
          controller.abort(new AiError("RUN_CANCELLED", "The live run has ended."));
          return withWorkspace(db, context, async (s) => {
            const ended = await finishWorkflowRun(s, run.id, status, code ?? null, {
              from: ["running"],
            });
            const actualCostUsd = ended?.actualCostUsd ?? (await runLedgerCost(s, run.id));
            await deleteWorkflowRun(s, run.id);
            return { actualCostUsd };
          });
        })();
        return finished;
      },
    };
  }

  async start(
    workspace: WorkspaceContext,
    type: string,
    rawInput: unknown,
    opts: { idempotencyKey: string },
  ): Promise<{ run: WorkflowRun; created: boolean }> {
    const def = this.definition(type);
    if (def.mode === "live")
      throw new AiError("REGISTRY_INVALID", `${type} is a live workflow; use startLive().`);
    const parsed = def.input.safeParse(rawInput);
    if (!parsed.success) {
      throw new AiError("WORKFLOW_INPUT_INVALID", `Invalid input for workflow ${type}.`, {
        issues: parsed.error.issues.slice(0, 10).map((i) => i.path.join(".") || "(root)"),
      });
    }
    if (!opts.idempotencyKey || opts.idempotencyKey.length > 200) {
      throw new AiError(
        "WORKFLOW_INPUT_INVALID",
        "An idempotency key of 1–200 characters is required.",
      );
    }
    return withWorkspace(this.opts.db, workspace, async (s) => {
      // The lock serialises starts per workspace, so the key check and the limits can't race.
      const limits = await lockAiLimits(s, this.opts.defaultLimits);
      const existing = await findWorkflowRunByKey(s, type, opts.idempotencyKey);
      if (existing) return { run: existing, created: false };
      await this.checkLimits(s, limits, def.budgetUsd, true);
      const run = await insertWorkflowRun(s, {
        type,
        idempotencyKey: opts.idempotencyKey,
        inputRef: parsed.data as Record<string, unknown>,
        budgetUsd: def.budgetUsd,
        reservedCostUsd: def.budgetUsd,
      });
      await this.opts.enqueue(s, { workspaceId: workspace.workspaceId, runId: run.id });
      return { run, created: true };
    });
  }

  /** Re-queue a failed run, or a run waiting for a person (with their answer). */
  async resume(
    workspace: WorkspaceContext,
    runId: string,
    resumeValue?: unknown,
  ): Promise<WorkflowRun> {
    return withWorkspace(this.opts.db, workspace, async (s) => {
      const limits = await lockAiLimits(s, this.opts.defaultLimits);
      const run = await getWorkflowRun(s, runId);
      if (!run) throw new AiError("WORKFLOW_NOT_FOUND", "No such workflow run.");
      let reserve: number;
      if (run.status === "failed") {
        reserve = Math.max(
          0,
          microsToUsd(usdToMicros(run.budgetUsd) - usdToMicros(run.actualCostUsd)),
        );
        await this.checkLimits(s, limits, reserve, true);
      } else if (run.status === "awaiting_human") {
        if (resumeValue === undefined)
          throw new AiError("RUN_NOT_RESUMABLE", "This run is waiting for a person's answer.");
        reserve = run.reservedCostUsd; // still held while it waited
      } else {
        throw new AiError("RUN_NOT_RESUMABLE", `A ${run.status} run can't be resumed.`);
      }
      const requeued = await requeueWorkflowRun(s, runId, {
        reservedCostUsd: reserve,
        resumeValue,
      });
      if (!requeued) throw new AiError("RUN_NOT_RESUMABLE", "The run changed state; try again.");
      await this.opts.enqueue(s, { workspaceId: workspace.workspaceId, runId });
      return requeued;
    });
  }

  /** End an active run (Req 7.5). A worker executing it notices within `cancelPollMs`. */
  async cancel(workspace: WorkspaceContext, runId: string): Promise<WorkflowRun | null> {
    return withWorkspace(this.opts.db, workspace, (s) =>
      finishWorkflowRun(s, runId, "cancelled", "RUN_CANCELLED", { from: ACTIVE }),
    );
  }

  /**
   * Mark an active run failed with a safe code, releasing its reservation: the job gave up
   * without the run finishing (worker crash, expiry → dead letter queue).
   */
  async fail(
    workspace: WorkspaceContext,
    runId: string,
    code: string,
  ): Promise<WorkflowRun | null> {
    return withWorkspace(this.opts.db, workspace, (s) =>
      finishWorkflowRun(s, runId, "failed", code, { from: ["queued", "running"] }),
    );
  }

  /** The worker job: run (or continue) one workflow. Never throws for workflow failures. */
  async execute(workspace: WorkspaceContext, runId: string): Promise<ExecuteResult> {
    const db = this.opts.db;
    const scoped = <T>(fn: (s: Scope) => Promise<T>) => withWorkspace(db, workspace, fn);

    const prepared = await scoped(async (s) => {
      const run = await getWorkflowRun(s, runId);
      if (!run) return null;
      // A workflow this process can start but not run (registered without its graph): end the
      // run with a safe code instead of failing the job until it's dead-lettered, so the screen
      // shows `failed` at once and its reservation is released.
      if (this.workflows.has(run.type) && !this.workflows.get(run.type)!.build) {
        const ended = await finishWorkflowRun(s, runId, "failed", "WORKFLOW_UNAVAILABLE", {
          from: ["queued", "running"],
        });
        return ended ? ("unavailable" as const) : null;
      }
      // A retry of a crashed job finds the run still `running` and continues it.
      const running = await updateWorkflowRunStatus(s, runId, "running", {
        from: ["queued", "running"],
      });
      if (!running) return null;
      return {
        run: running,
        spentMicros: usdToMicros(await runLedgerCost(s, runId)),
        resume: await takeResumeValue(s, runId),
      };
    });
    if (!prepared) return { status: "skipped" };
    if (prepared === "unavailable") return { status: "failed", errorCode: "WORKFLOW_UNAVAILABLE" };
    const { run, spentMicros, resume } = prepared;
    const def = this.definition(run.type);
    if (def.mode === "live") {
      // A live run is never a job (D13): end it rather than run its graph in the worker.
      await scoped((s) =>
        finishWorkflowRun(s, runId, "failed", "WORKFLOW_UNAVAILABLE", { from: ["running"] }),
      );
      return { status: "failed", errorCode: "WORKFLOW_UNAVAILABLE" };
    }
    const build = def.build;
    if (!build) {
      throw new AiError(
        "REGISTRY_INVALID",
        `This runner only starts runs; it can't execute ${run.type}.`,
      );
    }

    return inSpan(
      "workflow.run",
      {
        "ai.workspace_id": workspace.workspaceId,
        "ai.workflow_run_id": runId,
        "ai.workflow_type": run.type,
      },
      async (span) => {
        // Permissions are checked as of now: someone who lost access can't keep running agents.
        const role: Role | null = run.createdBy
          ? ((await getMembership(db, run.createdBy, workspace.workspaceId))?.role ?? null)
          : null;
        const budget = new BudgetHandle(
          { maxCostMicros: usdToMicros(run.budgetUsd) },
          { costMicros: spentMicros },
          null,
          "workflow",
        );
        const controller = new AbortController();
        const poll = setInterval(() => {
          scoped((s) => getWorkflowRun(s, runId))
            .then((r) => {
              if (!r || r.status === "cancelled")
                controller.abort(new AiError("RUN_CANCELLED", "The run was cancelled."));
            })
            .catch(() => {});
        }, this.opts.cancelPollMs ?? 1_000);
        poll.unref?.();

        const limiter = new ConcurrencyLimiter(def.maxConcurrency);
        const context: WorkspaceContext = {
          workspaceId: workspace.workspaceId,
          userId: run.createdBy,
        };
        const runtime: WorkflowRuntime = {
          runId,
          workspace: context,
          budget,
          signal: controller.signal,
          withScope: (fn) => withWorkspace(db, context, fn),
          limit: (fn) => limiter.run(fn),
          agentContext: {
            workspace: context,
            role,
            workflowRunId: runId,
            budget,
            signal: controller.signal,
            withScope: (fn) => withWorkspace(db, context, fn),
          },
        };
        const saver = new RlsCheckpointSaver(db, context, runId);
        const graph = build(runtime, saver);
        const cleanUp = async () => {
          if (!def.retainCheckpoints) await saver.deleteThread(runId).catch(() => {});
        };
        const config = { configurable: { thread_id: runId }, signal: controller.signal };

        try {
          const state = await graph.getState({ configurable: { thread_id: runId } });
          const hasCheckpoint = typeof state.config?.configurable?.checkpoint_id === "string";
          const input = resume
            ? new Command({ resume: resume.value })
            : hasCheckpoint
              ? null
              : def.input.parse(run.inputRef);
          await graph.invoke(input, config);
          const after = await graph.getState({ configurable: { thread_id: runId } });
          if (after.tasks.some((t) => t.interrupts.length > 0)) {
            // Waiting for a person (Req 7.4): the reservation stays held until the run ends.
            const waiting = await scoped((s) =>
              updateWorkflowRunStatus(s, runId, "awaiting_human", { from: ["running"] }),
            );
            span.set({ "ai.status": waiting ? "awaiting_human" : "cancelled" });
            return { status: waiting ? "awaiting_human" : "cancelled" };
          }
          const done = await scoped((s) =>
            finishWorkflowRun(s, runId, "succeeded", null, { from: ["running"] }),
          );
          span.set({ "ai.status": done ? "succeeded" : "cancelled" });
          await cleanUp();
          return { status: done ? "succeeded" : "cancelled" };
        } catch (err) {
          if (controller.signal.aborted) {
            // Cancelled meanwhile: record the final actual cost (cancel() released the reservation).
            await scoped((s) =>
              finishWorkflowRun(s, runId, "cancelled", "RUN_CANCELLED", {
                from: ["running", "cancelled"],
              }),
            );
            await cleanUp();
            return { status: "cancelled", errorCode: "RUN_CANCELLED" };
          }
          const code = isAiError(err)
            ? err.code
            : err instanceof WorkflowError
              ? err.code
              : "WORKFLOW_FAILED";
          await scoped((s) => finishWorkflowRun(s, runId, "failed", code, { from: ["running"] }));
          span.set({ "ai.status": "failed", "ai.error_code": code });
          return { status: "failed", errorCode: code };
        } finally {
          clearInterval(poll);
        }
      },
    );
  }
}
