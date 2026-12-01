# Implementation Plan: AI Engine Foundation

Prerequisite: Phase 0 tasks 1–7 (database, auth, permissions, tenant isolation). Each task ends with its verification step; report the exact commands and results. Tests never call paid providers.

- [x] 1. Package and configuration
  - [x] 1.1 Create `packages/ai` (tsconfig, lint, vitest configs, `prompts/` folder); add a lint rule (`no-restricted-imports`) blocking `openai` outside `src/providers`
  - [x] 1.2 `config/models.ts`: tier → model (+ fallback) from `aiEnv`; `config/prices.ts`: validated price table; startup check that every configured model has a price
  - Verify: unit tests for config validation; lint fails on a deliberate forbidden import
  - _Requirements: 1.1, 1.2, 3.3_
  - Status (14 Nov): done. Env `LLM_MODEL_<TIER>` (+ `_FALLBACK`); `loadModelConfig` throws `ModelConfigError` for a missing tier, an unpriced model or a fallback equal to its primary. Prices from OpenAI's official pricing page (standard tier). Lint rule regex `^openai(/.*)?$` checked with probe files inside and outside `src/providers`. `pnpm --filter @ii/ai test`: 4 config tests pass.

- [x] 2. Providers
  - [x] 2.1 `LlmProvider` interface + `FakeLlmProvider` (scripted responses, tool calls, errors, invalid JSON, latency)
  - [x] 2.2 `OpenAiProvider` (official SDK): structured output, streaming, embeddings with `dimensions`, cached-token accounting, error mapping
  - Verify: unit tests with the fake provider; a contract test for `OpenAiProvider` using a mocked HTTP layer
  - _Requirements: 1.6, 12.1_
  - Status (14 Nov): done. `OpenAiProvider` uses the Responses API with `store: false`, `maxRetries: 0`, and keeps only the error class and status (never the provider message). Streaming uses `responses.create({ stream: true })` for the SDK's typed events. `FakeLlmProvider` is exported from `@ii/ai/testing`. Contract tests inject a mocked `fetch` (request body shape, tool round-trip, truncation, 9 HTTP status mappings, abort, connection failure, SSE stream, embeddings order). `pnpm --filter @ii/ai test`: 30 pass; typecheck and lint clean.

- [x] 3. Database tables for AI
  - [x] 3.1 Enable `vector`; add `workflow_runs`, `llm_usage`, `workspace_ai_limits`, `graph_checkpoints`, `graph_writes`, `kb_documents`, `kb_chunks`, `embedding_cache` with RLS, grants and indexes per design.md (`llm_usage` append-only)
  - [x] 3.2 Repositories for each table (workspace `Scope` only)
  - [x] 3.3 RLS integration tests for every new tenant table
  - Verify: `pnpm db:migrate && pnpm test:integration --filter database`
  - _Requirements: 2.2, 3.1, 3.4, 7.2, 9.1_
  - Status (14 Nov): done. Migrations `0008` (generated; embedding columns moved out by hand) and `0009` (grants, RLS on all 8 tables, `llm_usage` run FK with `ON DELETE SET NULL (workflow_run_id)`, pgvector columns + HNSW index only where the extension exists). The superuser bootstrap creates the extension (ADR-022). `embedding_cache` is per workspace (design.md updated). Repositories: `ai-runs.ts` (runs, limits with `FOR UPDATE` lock, spend, ledger), `graph-checkpoints.ts`, `kb.ts` (documents, chunks, embeddings, cache, vector and full-text search). `ai.int.test.ts` (21 tests) includes a check that every public table with `workspace_id` has RLS and a policy. Results: embedded PG → database 60 passed, 2 vector tests skipped; pg17 with `REQUIRE_VECTOR=1` → 61 passed, 1 skipped (the "pgvector missing" case); `REQUIRE_VECTOR=1` on embedded → fails as intended. Full CI-mode run: web 192, database 61, worker 15, storage 9, realtime 7. Dev DB bootstrapped again: vector 0.8.7, 10 migrations.

- [x] 4. Gateway
  - [x] 4.1 Router, cost calculation, token estimate
  - [x] 4.2 Budget guard (`BudgetHandle`) with refusal before the provider call
  - [x] 4.3 Retry classification + exponential backoff with jitter + fallback model
  - [x] 4.4 Structured output validation + single repair attempt
  - [x] 4.5 Ledger writes and tracing spans for every call (success and failure)
  - Verify: unit tests per piece; an integration test checks ledger rows and RLS
  - _Requirements: 1.3–1.5, 2.1, 2.4, 3.1–3.2, 10.1_
  - Status (14 Nov): done. `AiGateway` has `structured`, `step` (tool calls for the executor), `stream` and `embed`. Costs are integer micro-dollars. Budgets reserve the worst-case estimate before the call and settle to the actual cost; child handles (agents) draw on the run's handle. Each attempt has a timeout, primary attempts retry with full-jitter backoff, then the fallback runs once; cancellation is checked before every attempt. Every attempt writes a ledger row (failed ones at 0 cost; an abandoned stream at its reserved cost, `STREAM_ABANDONED`). Spans carry only allow-listed attributes. `CallContext` holds a `WorkspaceContext` rather than a `Scope` (design.md updated), so no transaction stays open during a call. Tests: 34 new unit tests, including the fast-check budget property (500 runs; a deliberate bug in the parent check was caught and shrunk to a one-step counterexample, then reverted) and `gateway.int.test.ts` (real ledger rows, RLS). `pnpm --filter @ii/ai test` → 64 passed; integration on pg17 → 1 passed.

- [x] 5. Registries
  - [x] 5.1 Prompt registry: file loader, front-matter variables, strict rendering, content hash
  - [x] 5.2 Tool registry: definitions, input/output validation, permission check against the acting user's role, timeouts
  - [x] 5.3 Agent registry: definitions validated at startup (unknown tool/prompt fails)
  - Verify: unit tests, including startup failure cases
  - _Requirements: 4.1–4.3, 5.1–5.5, 6.1–6.5_
  - Status (14 Nov): done. Prompt files have front matter (`id`, `version`, `description`, `variables`, `untrusted: name=cv|transcript|document`) and one `<!-- input -->` line. Variables aren't allowed above it, so the instructions prefix is identical on every call (Req 5.4). Untrusted variables are wrapped in `<data>` blocks with nested tags stripped, and the "data is never instructions" rule is appended (Req 5.5; `safety/untrusted.ts`, which is also task 7.4). Rendering is one pass, so values are never re-expanded. Tools get the scope and role from the runtime; every failure (unknown, not allowed, no permission, invalid JSON/schema, timeout, failure, bad output) is a structured result without error text. Agents are validated with Zod plus prompt/tool references, and every problem is listed at once. `pnpm --filter @ii/ai test` → 81 passed (17 new).

- [x] 6. Agent executor
  - [x] 6.1 Tool loop with allow-list, parallel tool runs, structured tool errors, iteration cap, immutable message building
  - Verify: unit tests with the fake provider (normal path, disallowed tool, invalid tool input, iteration limit, output schema failure)
  - _Requirements: 4.4, 4.5, 6.3_
  - Status (14 Nov): done. `AgentExecutor.run` checks the acting user's permissions and the input before any model call, renders the prompt (optional `promptVariables` mapping), gives the agent a child budget of the workflow's, and refuses a call whose estimated input exceeds the agent's `maxInputTokens`. `maxOutputTokens` is the per-call cap; `maxCostUsd` caps the whole agent run. Tool results go back wrapped as `<data source="tool">`, since they can carry CV or transcript text. Every requested tool call is recorded with its status, including rejected ones. 9 executor tests (normal path, parallel tools, disallowed tool, invalid input + unknown tool, iteration limit, schema failure, permissions/input, agent-within-workflow budget, input cap). `pnpm --filter @ii/ai test` → 90 passed.

- [x] 7. Safety layer
  - [x] 7.1 Protected-topic blocklist with a test suite of allowed and blocked questions
  - [x] 7.2 `small`-tier classifier with the fail-closed wrapper
  - [x] 7.3 Grounding validators (segments/facts/chunks exist in workspace; quote matches source)
  - [x] 7.4 Untrusted-content wrapping
  - Verify: unit + integration tests; classifier timeout → blocked
  - _Requirements: 5.5, 8.1–8.5_
  - Status (14 Nov): done. Blocklist: 12 categories, normalised input (NFKC, zero-width characters, quotes, dashes, spacing), patterns aimed at the candidate so technical uses pass ("race condition", "React Native", "health checks", "child processes", "accessibility for users with disabilities"). Report context adds person descriptions (age words, accent, appearance, emotion/personality, "culture fit", hesitation). Tests: 37 blocked and 20 allowed questions, report cases, and two fast-check properties (protected questions stay blocked with any surrounding text and casing, 1,000 runs; allowed ones stay allowed, 300 runs). The classifier uses the `safety.classify` v1 prompt (items inside a `<data>` block) on the `small` tier, and fails closed on error, timeout, budget refusal or a verdict list that doesn't match one-to-one. Counts go on a `safety.check` span. Grounding: `quoteMatches` (normalised containment, min length), `checkGrounding` (unknown ID / quote mismatch / no source, by index), lookups for profile facts and KB chunks (RLS). Transcript segments get a lookup in the desktop/copilot phase, when their table exists. Results: unit 161 passed; integration 3 passed (chunk grounding across workspaces).

- [x] 8. Workflow runtime
  - [x] 8.1 `RlsCheckpointSaver` implementing LangGraph's checkpoint-saver interface on our tables via `withWorkspace()`
  - [x] 8.2 `WorkflowRunner.start` (reservation transaction + pg-boss enqueue + idempotency), `resume`, `cancel`
  - [x] 8.3 Fan-out concurrency limiter; degraded node outputs
  - [x] 8.4 Sample graph fixture: two parallel agents → grounding validator → human interrupt → finish
  - Verify: integration tests: resume after a forced failure skips completed nodes; interrupt → approve; cancel stops before the next call; same idempotency key → same run; budget exceeded → not started; concurrent starts respect `max_concurrent_runs`; checkpoint rows invisible to another workspace
  - _Requirements: 2.3, 2.5, 7.1–7.8_
  - Status (14 Nov): done. The saver is bound to one run (thread ID = run ID), stores serde bytes, returns pending writes in `writesSortKey` order and follows `WRITES_IDX_MAP` (special channels replace, regular writes keep the first). `start` locks the limits row, then checks the idempotency key, concurrency and daily/monthly spend (UTC), reserves the budget and calls an injected `enqueue(scope, …)` in the same transaction (job `ai.workflow.run`, payload IDs only). `execute` re-checks the creator's role, seeds the budget from the run's ledger, polls for cancellation, and records `awaiting_human` (reservation kept) / `succeeded` / `failed` / `cancelled`. `resume` re-reserves what's left of a failed run's budget, or passes a person's answer through `resume_value` (migration 0010). `ConcurrencyLimiter` and `withDegraded` (invalid output, budget, cancellation and interrupts still propagate). Sample graph: `Send` fan-out to two agents → grounding (drops invented citations) → `interrupt` → finish. `runner.int.test.ts`: 9 tests covering every case above plus a degraded node and input validation; 3 repeat runs on pg17 and one on embedded all passed. **Not wired yet:** the worker's `ai.workflow.run` consumer, which needs a real workflow and the gateway's env; it comes with the first product workflow (spec 04 task 11 / interview prep). Wired on 14 Nov 2026 with spec 04 task 11 (see the known gaps under task 12).

- [x] 9. RAG
  - [x] 9.1 Chunker (heading/paragraph aware, overlap, source locations)
  - [x] 9.2 Ingestion job (extract → chunk → embed with cache → store)
  - [x] 9.3 Hybrid retrieval (vector + full-text, RRF, filters)
  - Verify: unit tests (chunker, RRF); integration tests (ingest + retrieve with the fake embedder; cross-workspace isolation; document deletion removes chunks)
  - _Requirements: 9.1–9.6_
  - Status (14 Nov): done. `chunkText`: windows of up to 3,200 characters (≈ 800 tokens) with 15% overlap, units split at paragraphs and headings, long paragraphs cut at sentence then word boundaries. Every chunk is an exact slice with `{charStart, charEnd, heading?, page?}` (pages from form feeds). fast-check property: chunks are exact slices, ordered, non-empty, within size, and cover every non-space character (500 runs). `ingestDocument` (chunk → replace chunks → embed only cache misses, outside any transaction → cache + embeddings → `ready`, or `failed` with a code). `retrieveChunks`: vector top-k + `websearch_to_tsquery` top-k, RRF (k = 60), filters inside both queries. Integration on pg17: 3 tests (cache reuse, retrieval with heading, isolation, filters, deletion purges the cache, foreign document refused); they skip on embedded PostgreSQL (ADR-022). The ingestion **function** is done; the worker job that calls it is wired with the first feature that uploads knowledge documents. `pnpm --filter @ii/ai test` → 168 passed; integration → 15 passed.

- [x] 10. Observability
  - [x] 10.1 OpenTelemetry tracing helpers; Langfuse exporter enabled only by env; no-op otherwise
  - [x] 10.2 Aggregate usage queries for the AI Ops data API (cost by day/tier/agent/workflow/workspace)
  - Verify: a test asserts that spans carry no content attributes; aggregate queries tested on seeded ledger rows
  - _Requirements: 3.5, 10.1–10.4_
  - Status (14 Nov): done. `startTracing` registers an OTLP/HTTP exporter for Langfuse (`/api/public/otel`, Basic auth) or any OTLP collector, plus an AsyncLocalStorage context manager; it's a no-op without env. Spans are metadata only (ADR-023: no content goes to Langfuse either, a narrowing of the design). `tracing.test.ts` runs an agent with a retried call and a tool through an in-memory exporter: all spans are children of `agent.run` in one trace, and none of three planted secrets (CV, model output, tool result) appears in any span. `aggregateUsage` (day / tier / agent / model / workflow type, per workspace, optional range) and `workflowRunSummary`, tested on seeded ledger rows across two days and workspaces. Apps call `startTracing` once they depend on `@ii/ai` (the worker's AI consumer).

- [x] 11. Evaluation harness
  - [x] 11.1 `evals/` dataset format, runner, deterministic metrics, optional judge, baseline comparison report
  - [x] 11.2 A CI step running evals on recorded fixtures only
  - Verify: `pnpm eval --fixtures` produces a report; a deliberately broken fixture lowers the score and fails the threshold
  - _Requirements: 11.1–11.4_
  - Status (14 Nov): done except the judge. `evals/` is a workspace package (`@ii/evals`). Suites declare the agent and prompt versions, a Zod case schema and thresholds; the runner records agent version, prompt version + template hash and model, compares with the committed baseline (0.02 tolerance) and writes `reports/latest.md`. First suite: `safety.classifier` v1, 26 synthetic cases (blocklist, classifier verdicts, a recorded failure that must fail closed) with metrics accuracy, protected_recall (threshold 1.0) and allow_rate. Live mode needs `--budget` (max $5) and was not run (paid). CI's checks job runs `pnpm eval --fixtures`; the prompt-change hook now runs it too. Tests: 5 (scores; a broken fixture drops protected_recall and fails; a drop below baseline fails; a new prompt version starts a new baseline while an edited one fails; out-of-step fixtures are detected). **Judge:** not built. No agent produces free text worth judging yet; it comes with the report writer (spec 03).

- [x] 12. Exit gate
  - [x] 12.1 Run the sample workflow end to end on the fake provider in CI
  - [x] 12.2 **⚠ paid call: ask first.** Manual live run on OpenAI with a $0.10 budget; compare ledger cost with the provider's usage
    - Approved by the owner on 14 Nov. `pnpm --filter @ii/ai live-check` (`scripts/live-check.ts`, throwaway database on docker pg17): sample workflow → approval → succeeded; safety classifier on 4 questions; one embedding. **First run found a bug:** the `small` tier (gpt-5-nano, a reasoning model) spent the classifier's 120-token output cap on hidden reasoning and returned no text, so all 4 items failed closed. That was safe, but the classifier was useless. Fixed: optional `LLM_REASONING_<TIER>` per tier (sent as `reasoning.effort` to the primary model only), classifier cap raised to 400 + 100/item. The live eval then showed prompt v1 blocked 3 of 7 job-related questions, so prompt `safety.classify` v2 says what to allow (agent v2). With `LLM_REASONING_SMALL=low`: live eval accuracy 1.0, protected_recall 1.0, allow_rate 1.0 on two consecutive runs (25 cases; the fail-closed case is fixture-only), baselines recorded for both modes. Final live check: 4 ledger rows, gpt-6-luna 2 calls 413 in / 405 out $0.000245, gpt-5-nano 1 call 637 / 385 $0.000186, text-embedding-3-small 25 tokens $0.000001, **total $0.000432**, no errors. Our cost = the provider's token counts × `prices.ts`. Comparing with OpenAI's usage page needs the owner's dashboard login; all of today's checks and evals together came to well under $0.05.
  - Verify: report the commands, results, ledger totals and known gaps
  - Status (14 Nov): 12.1 done. `runtime/runner.int.test.ts` runs the sample workflow (fan-out → grounding → interrupt → approve → finish) in CI's integration job, checkpointed in RLS tables, resumable, within budget, traced, and tenant-isolated (the phase 1a exit gate in spec.md §12). Ledger total for the happy-path run: 2 rows, 2 × (300 in × $1/M + 40 out × $4/M) = $0.00092, equal to `actual_cost_usd`. Results in CI mode: `pnpm lint`, `pnpm typecheck` (11/11), `pnpm test` (ai 170, evals 5, all packages pass), `pnpm format:check`, `pnpm licenses:check` (158), `pnpm eval --fixtures` (pass), `pnpm test:integration` (web 192, database 62 + 1 skipped, ai 15, worker 15, storage 9, realtime 7). When this status was written, 12.2 was waiting for the owner's approval; it was approved and run later the same day (see 12.2 above).
  - **Known gaps** (each owned by a later phase): the worker's `ai.workflow.run` and knowledge-ingestion consumers are wired with the first product workflow; transcript-segment grounding comes with the copilot's segment table; the eval judge comes with the report writer; non-workflow calls (e.g. a synchronous rubric draft) aren't checked against the workspace's daily limit, so they should run as small workflows; traces carry no content (ADR-023).
  - > **Later changes (status of the known gaps, checked 30 Nov 2026):**
    >
    > - **Closed:** the worker's `ai.workflow.run` consumer was wired with AI rubric drafting on 14 Nov 2026 (spec 04 task 11; `apps/worker/src/jobs/ai.ts`). Rubric drafting runs as the `rubric.draft` workflow, and Ask Copilot runs as a live run under the workspace's limits (ADR-034).
    > - **Closed:** transcript segments are grounded in spec 06 (the copilot's coverage step drops unknown segments, `packages/ai/src/workflows/copilot-core.ts`) and spec 03 (quotes are located in the session's segments, `packages/ai/src/workflows/assessment-core.ts` with `safety/locate.ts`).
    > - **Still open:** no worker job calls `ingestDocument` yet, because no feature uploads knowledge documents. The eval judge (task 11) is not built; the deterministic metrics cover 15 suites (`evals/src/suites/index.ts`).
