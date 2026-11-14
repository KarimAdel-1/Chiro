import { and, eq, gte, inArray, sql } from "drizzle-orm";
import type { Scope } from "../context";
import {
  llmUsage,
  workflowRuns,
  workspaceAiLimits,
  type LlmUsageRow,
  type WorkflowRun,
  type WorkflowRunStatus,
  type WorkspaceAiLimits,
} from "../schema";

/**
 * Workflow runs, AI limits and the usage ledger (spec 02 Req 2, 3, 7). Every function takes a
 * workspace `Scope`; RLS backs it up. The ledger is insert-only here and for the app role.
 */

export const ACTIVE_RUN_STATUSES = ["queued", "running", "awaiting_human"] as const;

const runIn = (scope: Scope) => eq(workflowRuns.workspaceId, scope.ctx.workspaceId);

export async function insertWorkflowRun(
  scope: Scope,
  input: {
    type: string;
    idempotencyKey: string;
    inputRef: Record<string, unknown>;
    budgetUsd: number;
    reservedCostUsd: number;
    status?: WorkflowRunStatus;
  },
): Promise<WorkflowRun> {
  const [row] = await scope.tx
    .insert(workflowRuns)
    .values({ workspaceId: scope.ctx.workspaceId, createdBy: scope.ctx.userId, ...input })
    .returning();
  if (!row) throw new Error("insert workflow run returned no row");
  return row;
}

export async function getWorkflowRun(scope: Scope, runId: string): Promise<WorkflowRun | null> {
  const [row] = await scope.tx
    .select()
    .from(workflowRuns)
    .where(and(runIn(scope), eq(workflowRuns.id, runId)));
  return row ?? null;
}

export async function findWorkflowRunByKey(
  scope: Scope,
  type: string,
  idempotencyKey: string,
): Promise<WorkflowRun | null> {
  const [row] = await scope.tx
    .select()
    .from(workflowRuns)
    .where(
      and(
        runIn(scope),
        eq(workflowRuns.type, type),
        eq(workflowRuns.idempotencyKey, idempotencyKey),
      ),
    );
  return row ?? null;
}

/**
 * Change a run's status. `from` makes the change conditional (e.g. only cancel an active run);
 * returns null when the run doesn't exist or isn't in one of those states.
 */
export async function updateWorkflowRunStatus(
  scope: Scope,
  runId: string,
  to: WorkflowRunStatus,
  opts: { from?: readonly WorkflowRunStatus[]; errorCode?: string | null } = {},
): Promise<WorkflowRun | null> {
  const now = new Date();
  const [row] = await scope.tx
    .update(workflowRuns)
    .set({
      status: to,
      updatedAt: now,
      ...(opts.errorCode !== undefined ? { errorCode: opts.errorCode } : {}),
      ...(to === "running" ? { startedAt: sql`coalesce(${workflowRuns.startedAt}, now())` } : {}),
    })
    .where(
      and(
        runIn(scope),
        eq(workflowRuns.id, runId),
        opts.from ? inArray(workflowRuns.status, [...opts.from]) : undefined,
      ),
    )
    .returning();
  return row ?? null;
}

/**
 * End a run (Req 2.5): release the reservation and record the actual cost, summed from the run's
 * own ledger rows in the same statement.
 */
export async function finishWorkflowRun(
  scope: Scope,
  runId: string,
  status: Extract<WorkflowRunStatus, "succeeded" | "failed" | "cancelled">,
  errorCode: string | null = null,
  opts: { from?: readonly WorkflowRunStatus[] } = {},
): Promise<WorkflowRun | null> {
  const [row] = await scope.tx
    .update(workflowRuns)
    .set({
      status,
      errorCode,
      reservedCostUsd: 0,
      actualCostUsd: sql`(SELECT coalesce(sum(u.cost_usd), 0) FROM ${llmUsage} u
                          WHERE u.workspace_id = ${scope.ctx.workspaceId} AND u.workflow_run_id = ${runId})`,
      finishedAt: new Date(),
      updatedAt: new Date(),
    })
    .where(
      and(
        runIn(scope),
        eq(workflowRuns.id, runId),
        opts.from ? inArray(workflowRuns.status, [...opts.from]) : undefined,
      ),
    )
    .returning();
  return row ?? null;
}

/**
 * Queue a failed or waiting run again (resume, Req 7.3–7.4): reserve `reservedCostUsd` again and
 * store the person's answer to the interrupt, if any. Only from `failed` or `awaiting_human`.
 */
export async function requeueWorkflowRun(
  scope: Scope,
  runId: string,
  input: { reservedCostUsd: number; resumeValue?: unknown },
): Promise<WorkflowRun | null> {
  const [row] = await scope.tx
    .update(workflowRuns)
    .set({
      status: "queued",
      reservedCostUsd: input.reservedCostUsd,
      errorCode: null,
      finishedAt: null,
      updatedAt: new Date(),
      resumeValue: input.resumeValue === undefined ? null : input.resumeValue,
    })
    .where(
      and(
        runIn(scope),
        eq(workflowRuns.id, runId),
        inArray(workflowRuns.status, ["failed", "awaiting_human"]),
      ),
    )
    .returning();
  return row ?? null;
}

/** Read and clear a run's pending resume value (the worker consumes it once). */
export async function takeResumeValue(
  scope: Scope,
  runId: string,
): Promise<{ value: unknown } | null> {
  const [row] = await scope.tx
    .select({ value: workflowRuns.resumeValue })
    .from(workflowRuns)
    .where(and(runIn(scope), eq(workflowRuns.id, runId)))
    .for("update");
  if (!row || row.value === null) return null;
  await scope.tx
    .update(workflowRuns)
    .set({ resumeValue: null })
    .where(and(runIn(scope), eq(workflowRuns.id, runId)));
  return { value: row.value };
}

export async function deleteWorkflowRun(scope: Scope, runId: string): Promise<boolean> {
  const rows = await scope.tx
    .delete(workflowRuns)
    .where(and(runIn(scope), eq(workflowRuns.id, runId)))
    .returning({ id: workflowRuns.id });
  return rows.length > 0;
}

export async function countActiveWorkflowRuns(scope: Scope): Promise<number> {
  const [row] = await scope.tx
    .select({ n: sql<number>`count(*)::int` })
    .from(workflowRuns)
    .where(and(runIn(scope), inArray(workflowRuns.status, [...ACTIVE_RUN_STATUSES])));
  return row?.n ?? 0;
}

/* ---------------------------------------------------------------------------- limits */

export type AiLimitValues = Pick<
  WorkspaceAiLimits,
  "dailyCostLimitUsd" | "monthlyCostLimitUsd" | "maxConcurrentRuns"
>;

export async function getAiLimits(scope: Scope): Promise<WorkspaceAiLimits | null> {
  const [row] = await scope.tx
    .select()
    .from(workspaceAiLimits)
    .where(eq(workspaceAiLimits.workspaceId, scope.ctx.workspaceId));
  return row ?? null;
}

export async function setAiLimits(scope: Scope, limits: AiLimitValues): Promise<WorkspaceAiLimits> {
  const [row] = await scope.tx
    .insert(workspaceAiLimits)
    .values({ workspaceId: scope.ctx.workspaceId, ...limits })
    .onConflictDoUpdate({
      target: workspaceAiLimits.workspaceId,
      set: { ...limits, updatedAt: new Date() },
    })
    .returning();
  if (!row) throw new Error("set AI limits returned no row");
  return row;
}

/**
 * Lock the workspace's limits row for the rest of the transaction (Req 2.3: reservations are
 * serialised per workspace). Creates the row from `defaults` first if the workspace has none.
 */
export async function lockAiLimits(
  scope: Scope,
  defaults: AiLimitValues,
): Promise<WorkspaceAiLimits> {
  await scope.tx
    .insert(workspaceAiLimits)
    .values({ workspaceId: scope.ctx.workspaceId, ...defaults })
    .onConflictDoNothing({ target: workspaceAiLimits.workspaceId });
  const [row] = await scope.tx
    .select()
    .from(workspaceAiLimits)
    .where(eq(workspaceAiLimits.workspaceId, scope.ctx.workspaceId))
    .for("update");
  if (!row) throw new Error("AI limits row missing after insert");
  return row;
}

/**
 * Committed spend since `since`: actual ledger cost in the window plus the reservations of every
 * active run, whenever it started (conservative: a reservation counts against every window until
 * the run ends; design.md "Budgets"). A run's ledger rows and its reservation can overlap while it
 * runs, which also errs on the side of refusing.
 */
export async function spendSince(scope: Scope, since: Date): Promise<number> {
  const ws = scope.ctx.workspaceId;
  const res = await scope.tx.execute<{ spend: number }>(sql`
    SELECT (
      (SELECT coalesce(sum(cost_usd), 0) FROM ${llmUsage}
        WHERE workspace_id = ${ws} AND created_at >= ${since.toISOString()})
      +
      (SELECT coalesce(sum(reserved_cost_usd), 0) FROM ${workflowRuns}
        WHERE workspace_id = ${ws} AND status IN ('queued', 'running', 'awaiting_human'))
    )::float8 AS spend`);
  return Number(res.rows[0]?.spend ?? 0);
}

/* ---------------------------------------------------------------------------- ledger */

export type LlmUsageInput = Omit<LlmUsageRow, "id" | "workspaceId" | "createdAt">;

/** Append one ledger row (Req 3.1). No prompt or response content is accepted here. */
export async function insertLlmUsage(scope: Scope, input: LlmUsageInput): Promise<LlmUsageRow> {
  const [row] = await scope.tx
    .insert(llmUsage)
    .values({ workspaceId: scope.ctx.workspaceId, ...input })
    .returning();
  if (!row) throw new Error("insert llm usage returned no row");
  return row;
}

export async function listLlmUsageForRun(scope: Scope, runId: string): Promise<LlmUsageRow[]> {
  return scope.tx
    .select()
    .from(llmUsage)
    .where(and(eq(llmUsage.workspaceId, scope.ctx.workspaceId), eq(llmUsage.workflowRunId, runId)))
    .orderBy(llmUsage.createdAt);
}

/** Sum of the ledger for one run: what the run has really spent so far (resume, Req 7.3). */
export async function runLedgerCost(scope: Scope, runId: string): Promise<number> {
  const [row] = await scope.tx
    .select({ cost: sql<number>`coalesce(sum(${llmUsage.costUsd}), 0)::float8` })
    .from(llmUsage)
    .where(and(eq(llmUsage.workspaceId, scope.ctx.workspaceId), eq(llmUsage.workflowRunId, runId)));
  return Number(row?.cost ?? 0);
}

export async function ledgerSince(scope: Scope, since: Date): Promise<LlmUsageRow[]> {
  return scope.tx
    .select()
    .from(llmUsage)
    .where(and(eq(llmUsage.workspaceId, scope.ctx.workspaceId), gte(llmUsage.createdAt, since)))
    .orderBy(llmUsage.createdAt);
}

/* ---------------------------------------------------------------------------- aggregates */

/** Dimensions for the AI Ops data API (Req 3.5, 10.4). */
export const USAGE_GROUPS = ["day", "tier", "agent", "model", "workflow_type"] as const;
export type UsageGroup = (typeof USAGE_GROUPS)[number];

export type UsageAggregate = {
  key: string;
  calls: number;
  errors: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  costUsd: number;
};

// Fixed SQL per dimension: the group expression is never built from input.
const GROUP_SQL: Record<UsageGroup, string> = {
  day: `to_char(u.created_at AT TIME ZONE 'UTC', 'YYYY-MM-DD')`,
  tier: `u.tier`,
  agent: `u.agent_id`,
  model: `u.model`,
  workflow_type: `coalesce(r.type, '(no workflow)')`,
};

/** Spend and usage in this workspace, grouped by one dimension, for [since, until). */
export async function aggregateUsage(
  scope: Scope,
  opts: { groupBy: UsageGroup; since: Date; until?: Date },
): Promise<UsageAggregate[]> {
  if (!USAGE_GROUPS.includes(opts.groupBy)) throw new TypeError("unknown usage group");
  const key = sql.raw(GROUP_SQL[opts.groupBy]);
  const until = opts.until ? sql`AND u.created_at < ${opts.until.toISOString()}` : sql``;
  const res = await scope.tx.execute<{
    key: string;
    calls: number;
    errors: number;
    input_tokens: string;
    cached_input_tokens: string;
    output_tokens: string;
    cost_usd: number;
  }>(sql`
    SELECT ${key} AS key,
           count(*)::int AS calls,
           count(*) FILTER (WHERE u.status = 'error')::int AS errors,
           coalesce(sum(u.input_tokens), 0)::bigint AS input_tokens,
           coalesce(sum(u.cached_input_tokens), 0)::bigint AS cached_input_tokens,
           coalesce(sum(u.output_tokens), 0)::bigint AS output_tokens,
           coalesce(sum(u.cost_usd), 0)::float8 AS cost_usd
    FROM ${llmUsage} u
    LEFT JOIN ${workflowRuns} r ON r.workspace_id = u.workspace_id AND r.id = u.workflow_run_id
    WHERE u.workspace_id = ${scope.ctx.workspaceId}
      AND u.created_at >= ${opts.since.toISOString()} ${until}
    GROUP BY 1
    ORDER BY ${opts.groupBy === "day" ? sql`1 ASC` : sql`cost_usd DESC, 1 ASC`}`);
  return res.rows.map((r) => ({
    key: r.key,
    calls: r.calls,
    errors: r.errors,
    inputTokens: Number(r.input_tokens),
    cachedInputTokens: Number(r.cached_input_tokens),
    outputTokens: Number(r.output_tokens),
    costUsd: Number(r.cost_usd),
  }));
}

/** Workflow runs started in [since, now) by type and status, with their actual cost. */
export async function workflowRunSummary(
  scope: Scope,
  since: Date,
): Promise<{ type: string; status: WorkflowRunStatus; runs: number; costUsd: number }[]> {
  const res = await scope.tx.execute<{
    type: string;
    status: WorkflowRunStatus;
    runs: number;
    cost_usd: number;
  }>(sql`
    SELECT type, status, count(*)::int AS runs, coalesce(sum(actual_cost_usd), 0)::float8 AS cost_usd
    FROM ${workflowRuns}
    WHERE workspace_id = ${scope.ctx.workspaceId} AND created_at >= ${since.toISOString()}
    GROUP BY type, status
    ORDER BY type, status`);
  return res.rows.map((r) => ({
    type: r.type,
    status: r.status,
    runs: r.runs,
    costUsd: Number(r.cost_usd),
  }));
}

/* ---------------------------------------------------------------------------- by input */

/** The newest run of `type` whose `input_ref[key]` equals `value` (screens show its status). */
export async function latestWorkflowRunFor(
  scope: Scope,
  type: string,
  key: string,
  value: string,
): Promise<WorkflowRun | null> {
  const [row] = await scope.tx
    .select()
    .from(workflowRuns)
    .where(
      and(
        runIn(scope),
        eq(workflowRuns.type, type),
        sql`${workflowRuns.inputRef} ->> ${key} = ${value}`,
      ),
    )
    .orderBy(sql`${workflowRuns.createdAt} DESC`)
    .limit(1);
  return row ?? null;
}

/**
 * Delete runs whose `input_ref[key]` is one of `values`, with their checkpoints (FK cascade).
 * Used when a candidate is deleted: their parse runs' checkpoints hold CV text (spec §8, the
 * deletion cascade). Ledger rows stay, with the run link cleared.
 */
export async function deleteWorkflowRunsForInput(
  scope: Scope,
  key: string,
  values: string[],
): Promise<number> {
  if (values.length === 0) return 0;
  const rows = await scope.tx
    .delete(workflowRuns)
    .where(
      and(
        runIn(scope),
        sql`${workflowRuns.inputRef} ->> ${key} IN (SELECT jsonb_array_elements_text(${JSON.stringify(values)}::jsonb))`,
      ),
    )
    .returning({ id: workflowRuns.id });
  return rows.length;
}
