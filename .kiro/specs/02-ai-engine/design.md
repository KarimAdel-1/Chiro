# Design: AI Engine Foundation

## Overview

`packages/ai` is a library used by `apps/worker` (prep, analysis, RAG ingestion), `apps/realtime` (copilot) and `apps/web` (small synchronous calls such as rubric drafting). It has five layers:

```
Workflows (LangGraph graphs: prep, copilot, analysis, …)      ← later specs
   │ use
Runtime   WorkflowRunner · RLS checkpointer · interrupts · cancellation · fan-out limits
   │ runs
Agents    Agent registry · Prompt registry · Tool registry · AgentExecutor (tool loop)
   │ call
Gateway   Router (tier→model) · Budget guard · Retry/fallback · Structured output · Ledger · Tracing
   │ via
Providers OpenAI provider · Fake provider (tests)
```

Cross-cutting: safety layer, RAG, observability.

## Package layout

```
packages/ai/
  prompts/<prompt-id>/v1.md          versioned prompt files (front matter: variables)
  src/
    config/        models.ts (tier map from env), prices.ts (validated price table)
    providers/     types.ts (LlmProvider), openai.ts, fake.ts
    gateway/       gateway.ts, router.ts, budget.ts, retry.ts, structured.ts, ledger.ts, cost.ts
    registry/      agents.ts, prompts.ts, tools.ts
    runtime/       runner.ts, checkpointer.ts, executor.ts, nodes.ts (fan-out limiter, degraded outputs)
    safety/        blocklist.ts, classifier.ts, grounding.ts, untrusted.ts
    rag/           ingest.ts (embeds with the cache), chunk.ts, rrf.ts, retrieve.ts
    observability/ tracing.ts (OTel spans), setup.ts (startTracing: OTLP / Langfuse exporter)
    testing/       FakeLlmProvider export (@ii/ai/testing)
    errors.ts      AiError and the error codes below
    index.ts
evals/                               workspace package @ii/evals
  datasets/<suite-id>/v<N>.jsonl
  baselines/<suite-id>.<mode>.json
  src/runner.ts, src/cli.ts, src/suites/
```

As built, 14 Nov 2026. Later specs added `workflows/`, speech and transcription providers, and more safety helpers (`light.ts`, `locate.ts`) to the same package. See "Later changes" in requirements.md for the decisions that changed the engine after this design.

## Key interfaces

```ts
type Tier = "fast" | "balanced" | "advanced" | "small" | "embedding";

interface LlmProvider {
  complete(req: ProviderRequest, signal: AbortSignal): Promise<ProviderResponse>;
  stream(req: ProviderRequest, signal: AbortSignal): AsyncIterable<ProviderStreamEvent>;
  embed(
    req: { model: string; input: string[]; dimensions: number },
    signal: AbortSignal,
  ): Promise<{ vectors: number[][]; usage: Usage }>;
}

interface CallContext {
  // Workspace + acting user (WorkspaceContext, not a Scope): the ledger writes each row in its
  // own short withWorkspace() transaction, so no transaction stays open during a model call.
  workspace: WorkspaceContext;
  workflowRunId: string | null;
  agent: { id: string; version: number };
  prompt: { id: string; version: number; hash: string };
  budget: BudgetHandle; // remaining agent + workflow budget
  signal: AbortSignal; // cancellation
}

interface AiGateway {
  structured<T>(
    ctx: CallContext,
    req: {
      tier: Tier;
      messages: Message[];
      schema: ZodType<T>;
      maxOutputTokens: number;
      tools?: ToolSpec[];
    },
  ): Promise<T>;
  stream(
    ctx: CallContext,
    req: { tier: Tier; messages: Message[]; maxOutputTokens: number },
  ): AsyncIterable<string>;
  embed(ctx: CallContext, texts: string[]): Promise<number[][]>;
}

interface AgentDefinition<I, O> {
  id: string;
  version: number;
  description: string;
  tier: Tier;
  prompt: { id: string; version: number };
  input: ZodType<I>;
  output: ZodType<O>;
  tools: string[];
  maxIterations: number;
  budget: { maxInputTokens: number; maxOutputTokens: number; maxCostUsd: number };
  timeoutMs: number;
  retry: { maxAttempts: number };
  permissions: Permission[];
}

interface ToolDefinition<I, O> {
  id: string;
  description: string;
  input: ZodType<I>;
  output: ZodType<O>;
  permission: Permission;
  timeoutMs: number;
  sideEffects: boolean;
  run(input: I, ctx: { scope: Scope; signal: AbortSignal }): Promise<O>;
}
```

## Gateway call sequence

1. **Resolve** tier → model (+ optional fallback) from config.
2. **Estimate** input tokens (rough characters ÷ 4 estimate, conservative) + `maxOutputTokens` → estimated cost from the price table. **Refuse** if it exceeds the remaining agent or workflow budget.
3. **Open a span** (`llm.call`): tier, model, agent, prompt version. No content in logs; content goes only to the self-hosted Langfuse span when enabled.
4. **Call** the provider with timeout + abort signal. Retry errors that can recover (429/408/5xx/connection) with exponential backoff + jitter. After retries are exhausted, try the fallback model once if configured.
5. **Validate** structured output with Zod. On failure: one repair call (the original request + the validation error summary + "return only valid JSON for this schema"), then `AI_OUTPUT_INVALID`.
6. **Record** an `llm_usage` row with the actual tokens (incl. cached input), actual cost, latency, status and attempt; **decrement** the budget handle.

## Budgets

- `workspace_ai_limits`: one row per workspace: `daily_cost_limit_usd`, `monthly_cost_limit_usd`, `max_concurrent_runs`. Defaults come from config when no row exists.
- **Reservation:** `WorkflowRunner.start()` runs in one transaction:
  1. lock the workspace's limits row (`SELECT … FOR UPDATE`);
  2. compute today's and this month's spend (actual `llm_usage` cost + active reservations);
  3. count active runs;
  4. if within limits, insert `workflow_runs` with `reserved_cost_usd` = the workflow's budget, status `running`;
  5. enqueue the pg-boss job in the same transaction.
- **Release:** on completion, `reserved_cost_usd` is set to 0 and `actual_cost_usd` = the sum of the run's ledger rows.
- The per-call guard uses an in-memory `BudgetHandle` per run, seeded from the run's budget minus the cost already recorded (correct after resume).

## Data model (new tables, all tenant-owned with RLS)

```
workflow_runs     id, workspace_id, type, status(queued|running|awaiting_human|succeeded|failed|cancelled),
                  idempotency_key (unique per workspace+type), input_ref jsonb (IDs only),
                  budget_usd, reserved_cost_usd, actual_cost_usd, error_code, created_by,
                  resume_value jsonb (a person's answer to an interrupt, consumed once by the
                  worker; kept here under RLS rather than in the job queue; migration 0010),
                  created_at, started_at, finished_at
llm_usage         id, workspace_id, workflow_run_id?, agent_id, agent_version, prompt_id, prompt_version,
                  prompt_hash, tier, model, input_tokens, cached_input_tokens, output_tokens,
                  cost_usd numeric(12,6), latency_ms, status, error_code, attempt, created_at
                  (append-only: SELECT, INSERT only)
workspace_ai_limits workspace_id (pk), daily_cost_limit_usd, monthly_cost_limit_usd, max_concurrent_runs
graph_checkpoints workspace_id, thread_id, checkpoint_ns, checkpoint_id, parent_checkpoint_id, checkpoint bytea/jsonb, metadata jsonb, created_at
graph_writes      workspace_id, thread_id, checkpoint_ns, checkpoint_id, task_id, idx, channel, value, created_at
kb_documents      id, workspace_id, client_organization_id?, kind(question_bank|guideline|job_description|tech_stack|other),
                  title, source_ref, storage_key?, content_hash, status, created_by, created_at
kb_chunks         id, workspace_id, document_id, ordinal, text, tsv tsvector (generated), source_location jsonb,
                  content_hash, embedding vector(1536), embedding_model, created_at
                  indexes: HNSW on embedding (cosine), GIN on tsv, btree (workspace_id, document_id)
embedding_cache   workspace_id + content_hash + embedding_model (pk), embedding vector(1536)
                  (per workspace with RLS: embeddings derive from tenant text; ADR-022)
graph_* / llm_usage: thread_id = workflow run ID (FK, cascade); llm_usage keeps its row and
                  clears workflow_run_id when the run is deleted
vector columns:   only created where pgvector is installed (ADR-022); REQUIRE_VECTOR=1 in CI
```

**Checkpointer:** a custom `RlsCheckpointSaver` that implements LangGraph's checkpoint-saver interface on our own tables through `withWorkspace()`. We don't use the library's default Postgres saver, because its tables don't carry `workspace_id`/RLS (ADR-003: agent state contains candidate content).
**Embedding size:** 1536, requested explicitly through the embeddings API's `dimensions` parameter, so the column type stays fixed if the model changes.

## Agent executor (tool loop)

1. Render the prompt (strict variables) and put untrusted data in delimited blocks (`safety/untrusted.ts`).
2. Loop up to `maxIterations`:
   - call `gateway.structured` with the agent's allowed tools;
   - if the model requests tools, validate each call against the allow-list and the tool's input schema;
   - run the tools in parallel with their timeouts;
   - append the results (or structured errors);
   - continue.
3. Stop when the model returns final output, which must pass the agent's output schema. Hitting the cap → `AGENT_ITERATION_LIMIT`.
4. State is never mutated in place; each iteration builds a new message list (reference-study §1).

## Workflow runner

- `start(type, input, { idempotencyKey })` → reservation transaction → pg-boss job → returns the run ID (or the existing run for the same key).
- The worker job loads the graph by type, builds the `RlsCheckpointSaver` for the run's workspace, and invokes it with `thread_id = run.id`.
- `resume(runId, humanInput?)` continues from the last checkpoint (after a failure, or with an approval for an interrupt).
- `cancel(runId)` sets the status; the gateway checks the run's abort signal (a polled flag) before every call.
- Fan-out uses LangGraph `Send` with a semaphore sized by the workflow's `maxConcurrency`.
- Each node can declare a `degraded(error)` output used when it fails for reasons that aren't validation or budget.

## Safety layer

- `blocklist.ts`: maintained term and pattern lists per protected category (age, family/pregnancy, health/disability, religion, ethnicity/nationality, sexual orientation, politics, union membership, criminal record where restricted). Tested with positive and negative examples.
- `classifier.ts`: a `small`-tier structured check `{ category, blocked, reason }`, with a fail-closed wrapper.
- `grounding.ts`: `assertSegmentsExist(scope, ids)`, `assertQuoteMatches(quote, sourceText)` (whitespace/case-normalised containment), `assertFactsExist`, `assertChunksExist`.
- `untrusted.ts`: wraps content in `<data source="cv|transcript|document" id="…">…</data>` blocks, stripping any closing tags inside the content.

## RAG

- **Chunking:** about 800-token windows with about 15% overlap, split on headings/paragraphs first; each chunk keeps `{page?, heading?, charStart, charEnd}`.
- **Retrieval:**
  1. top-k by cosine similarity;
  2. top-k by `ts_rank` from full-text search;
  3. merge with reciprocal-rank fusion (k=60);
  4. apply metadata filters;
  5. return `{chunkId, documentId, text, sourceLocation, score}`.
- Ingestion runs as a pg-boss job; the embedding cache avoids paying twice.

## Observability

- `tracing.ts` creates OpenTelemetry spans: `workflow.run` → `graph.node` → `agent.run` → `tool.call` / `llm.call`. The run ID and workspace ID are attributes; content is never a span attribute.
- Langfuse (when `LANGFUSE_*` is set) receives the same metadata-only spans over OTLP/HTTP. Changed on 14 Nov from "inputs/outputs for `llm.call` spans": no content is exported (ADR-023).
- pino logger with a redaction list shared with the API.

## Error codes

`BUDGET_EXCEEDED`, `AI_OUTPUT_INVALID`, `AI_PROVIDER_UNAVAILABLE`, `AI_TIMEOUT`, `AGENT_ITERATION_LIMIT`, `TOOL_NOT_ALLOWED`, `TOOL_INPUT_INVALID`, `SAFETY_BLOCKED`, `GROUNDING_FAILED`, `RUN_CANCELLED`, `CONCURRENCY_LIMIT`.

## Testing strategy

- **Unit:** router, cost calculation, budget estimate/refusal, retry classification, structured repair path, prompt rendering (missing/extra variables), untrusted wrapping, blocklist cases, grounding checks, RRF merge, chunker.
- **Integration (embedded PostgreSQL, fake provider):**
  - reservation and limits (including concurrent starts);
  - ledger rows and RLS;
  - checkpoint + resume after a forced node failure;
  - interrupt + approve;
  - cancellation;
  - idempotency;
  - fan-out concurrency;
  - RAG ingestion + hybrid retrieval + cross-workspace isolation;
  - checkpoint tables isolated by RLS.
- **Sample workflow** (`runtime/__fixtures__/sample-graph.ts`): two parallel agents → grounding validator → interrupt → finish. Used as the exit-gate test.
- **Manual live check:** the same sample on OpenAI with a $0.10 budget, verifying ledger costs against the provider's usage.
