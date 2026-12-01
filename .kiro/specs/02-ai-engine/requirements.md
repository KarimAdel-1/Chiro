# Requirements: AI Engine Foundation

## Introduction

This spec builds `packages/ai`: the shared engine every AI feature uses (interview prep, live copilot, post-interview analysis, rubric drafting, CV parsing). It contains no product workflow itself. Those come in later specs and plug into this engine.

Sources of truth:

- #[[file:docs/product/spec.md]]
- #[[file:docs/architecture/decisions.md]] (ADR-006, 007, 008, 010, 013)
- #[[file:docs/architecture/reference-study.md]]

**Exit gate:** a sample two-agent workflow (fan-out + validator + human interrupt) runs end to end on a fake provider in tests and on OpenAI in a manual check. It is checkpointed, resumable after a forced failure, within budget, fully traced and recorded in the usage ledger, and isolated per workspace.

## Later changes

The requirements below are kept as written on 9–14 Nov 2026. Accepted decisions since then (docs/architecture/decisions.md) changed the engine in these places:

- **15 Nov 2026, ADR-024:** a sixth tier, `vision`, for the CV OCR fallback (Req 1.2). It is configured by env like the others.
- **17 Nov 2026, spec 06 D13:** `WorkflowRunner.startLive()` adds live runs for the copilot and practice sessions. A live run reserves its budget and respects the workspace limits like any run (Req 2.3), but it runs turns in `apps/realtime` without a job or checkpointer (Req 7.2), and the run is deleted when it finishes.
- **29 Nov 2026, ADR-035:** prompts send explicit prompt-cache points after their stable part (Req 5.4). With `LLM_BACKGROUND_SERVICE_TIER=flex`, worker calls use the cheaper flex tier, and the last attempt always uses the standard tier.

## Out of scope

- Product workflows (prep, copilot, analysis): later specs.
- Speech-to-text and the desktop app: Phase 3 spec (`.kiro/specs/06-desktop-live-copilot/`).
- Billing and credits (ADR-015).
- AI Ops dashboard UI: Phase 5 (this spec provides its data API). The current roadmap (docs/product/spec.md §12) no longer lists this screen. The aggregates exist (`aggregateUsage`, `workflowRunSummary` in `packages/database/src/repositories/ai-runs.ts`), but no screen uses them yet.

## Requirements

### Requirement 1: Single AI gateway

**User story:** As the platform, I want every model call to go through one gateway, so that routing, budgets, cost tracking and validation are consistent.

#### Acceptance criteria

1. All chat-completion and embedding calls SHALL go through `AiGateway`; a lint rule or test SHALL fail if the OpenAI SDK is imported outside `packages/ai/src/providers`.
2. Callers SHALL request a **tier** (`fast`, `balanced`, `advanced`, `small`, `embedding`), never a model name. The tier-to-model map SHALL come from configuration (env).
3. WHEN a structured output is requested THEN the gateway SHALL validate the response with the caller's Zod schema; IF validation fails THEN it SHALL make one constrained repair attempt; IF that fails THEN it SHALL return a typed `AI_OUTPUT_INVALID` error.
4. The gateway SHALL retry only errors that can recover (rate limit, timeout, 5xx, connection) with exponential backoff and jitter, up to the caller's retry policy; it SHALL NOT retry invalid requests.
5. Each call SHALL have a timeout. IF a fallback model is configured for the tier AND the primary fails with an error that can recover after retries THEN the gateway SHALL try the fallback once.
6. The gateway SHALL support streaming text for UI-facing calls and non-streaming structured calls.

### Requirement 2: Budgets and limits

**User story:** As the business, I want hard limits on AI spend, so that no agent, workflow or customer can generate runaway costs.

#### Acceptance criteria

1. Every call SHALL carry a max output token limit taken from the agent's config.
2. Every agent run SHALL have token and cost budgets; every workflow run SHALL have a total cost budget; every workspace SHALL have daily and monthly cost limits and a concurrent workflow limit.
3. WHEN a workflow starts THEN the system SHALL **reserve** its budget against the workspace limit inside a transaction that locks the workspace's budget row; IF the reservation would exceed the limit THEN the workflow SHALL NOT start and SHALL return `BUDGET_EXCEEDED`.
4. WHEN a call's estimated cost would exceed the remaining agent or workflow budget THEN the gateway SHALL refuse the call with `BUDGET_EXCEEDED` before contacting the provider.
5. WHEN a workflow ends (success, failure or cancellation) THEN the reservation SHALL be released and replaced by the actual cost.
6. Budget checks SHALL use our database, never the observability tool.

### Requirement 3: Usage ledger

**User story:** As an operator, I want every model call recorded with its cost, so that I can attribute spend per workspace, workflow, agent and prompt.

#### Acceptance criteria

1. Each call SHALL write one `llm_usage` row: workspace, workflow run, agent ID + version, prompt ID + version, tier, model, input tokens, cached input tokens, output tokens, cost (USD, from the price table), latency, status, error code, attempt number.
2. The ledger SHALL NOT store prompt or response content.
3. Cost SHALL be computed from a validated price table (per million input, cached input and output tokens per model) in configuration; a call to a model missing from the table SHALL fail at startup validation, not at runtime.
4. `llm_usage` SHALL be tenant-owned with RLS, append-only for the app role.
5. The system SHALL provide aggregate queries: cost by day, by tier, by agent, by workflow type, per workspace.

### Requirement 4: Agent registry

**User story:** As a developer, I want agents defined as versioned configuration, so that behaviour is explicit, reviewable and reproducible.

#### Acceptance criteria

1. Each agent SHALL be defined with: ID, version, description, tier, prompt ID + version, input schema, output schema, allowed tool IDs, max iterations, token budget, cost budget, timeout, retry policy and required permissions.
2. Agent definitions SHALL be validated at startup; an unknown tool or prompt reference SHALL fail startup.
3. Every run SHALL record the agent ID and version used.
4. An agent SHALL be able to call only the tools on its allow-list; any other tool call SHALL be rejected and recorded.
5. Tool loops SHALL stop at the agent's max iterations.

### Requirement 5: Prompt registry

**User story:** As a developer, I want prompts versioned as files, so that prompt changes are reviewed like code and traceable in every run.

#### Acceptance criteria

1. Prompts SHALL live in `packages/ai/prompts/<prompt-id>/v<N>.md` with front matter declaring their variables.
2. Rendering SHALL fail if a declared variable is missing or an undeclared variable is passed.
3. Each render SHALL produce a content hash recorded with the run.
4. Prompt layout SHALL put stable content first (role, rules, schemas) and changing content last, to benefit from provider prompt caching.
5. Untrusted content (CV text, transcripts, uploaded documents) SHALL be inserted only inside clearly delimited data blocks, with an instruction that data blocks are never instructions.

### Requirement 6: Tool registry

**User story:** As the platform, I want tools to enforce permissions and tenant scope themselves, so that agents can never reach data they shouldn't.

#### Acceptance criteria

1. Each tool SHALL declare: ID, description, input and output Zod schemas, required permission, timeout and whether it has side effects.
2. Tools SHALL receive the workspace `Scope` and acting user from the runtime, never from the model.
3. Tool inputs from the model SHALL be validated; invalid input SHALL return a structured error to the agent, not throw.
4. Tool calls SHALL be traced (name, duration, status), without content in logs.
5. Unknown tool names SHALL be errors.

### Requirement 7: Workflow runtime

**User story:** As a user, I want long AI workflows to survive failures and wait for my approval, so that work is never lost or silently auto-approved.

#### Acceptance criteria

1. Workflows SHALL be LangGraph.js graphs executed by a `WorkflowRunner` that creates a `workflow_runs` row (type, status, budget, actual cost, timestamps, error code, idempotency key).
2. Graph state SHALL be checkpointed after every node to PostgreSQL, in tenant-owned tables protected by RLS.
3. WHEN a run fails at a node THEN a later resume SHALL continue from the last checkpoint without re-running completed nodes.
4. Workflows SHALL support human-approval interrupts; a run waiting for approval SHALL have status `awaiting_human`.
5. Runs SHALL be cancellable; a cancelled run SHALL stop before its next model call.
6. Triggering the same workflow with the same idempotency key SHALL return the existing run, not start a new one.
7. Parallel fan-out SHALL respect a configured concurrency limit.
8. A failed node SHALL degrade to a clearly labelled result (e.g. "Not assessed: analysis failed") where the workflow defines a degraded output, instead of failing the whole run.

### Requirement 8: Safety layer

**User story:** As a hiring team, I need AI output to stay job-related and grounded, so that the product never suggests unlawful questions or invents evidence.

#### Acceptance criteria

1. A deterministic protected-topic filter SHALL check every suggested question and every generated report sentence that refers to the candidate.
2. A `small`-tier classifier SHALL check for protected-topic, non-job-related, leading and injection-echo content, with structured output.
3. The safety layer SHALL **fail closed**: IF the classifier errors or times out THEN the content SHALL be blocked.
4. Grounding validators SHALL verify that every cited segment/fact/chunk ID exists in the workspace and that every quote matches its source text (normalised whitespace and case).
5. Blocked or invalid items SHALL be counted per run and visible in traces, without storing the blocked text in logs.

### Requirement 9: RAG

**User story:** As a recruiter, I want the AI to use my workspace's question bank and client knowledge, with sources, so that suggestions reflect how we interview.

#### Acceptance criteria

1. The system SHALL store knowledge documents, chunks and embeddings as tenant-owned tables with RLS.
2. An ingestion job SHALL extract text, chunk it with overlap, embed the chunks and record each chunk's source location.
3. Retrieval SHALL combine vector similarity and full-text search with reciprocal-rank fusion, support metadata filters, and return chunk IDs and source references for citation.
4. Retrieval SHALL never return chunks from another workspace (tested).
5. Deleting a document SHALL delete its chunks and embeddings.
6. Embeddings SHALL be cached by chunk content hash and embedding model.

### Requirement 10: Observability

**User story:** As an operator, I want to see what every workflow did, how long it took and what it cost, so that I can debug failures and control quality and spend.

#### Acceptance criteria

1. Every workflow run SHALL produce one trace with spans for nodes, agent runs, tool calls and model calls, linked by the run ID.
2. Traces SHALL export via OpenTelemetry and, when configured, to self-hosted Langfuse; with no exporter configured, tracing SHALL be a no-op.
3. Application logs SHALL never contain prompts, responses, CV text, transcripts, tokens or secrets.
4. The ledger and run tables SHALL provide the data API for the AI Ops dashboard.

### Requirement 11: Evaluation

**User story:** As a developer, I want automated evaluations, so that prompt or model changes can't silently make outputs worse.

#### Acceptance criteria

1. `evals/` SHALL contain versioned datasets (synthetic or licensed only) with expected outputs per agent.
2. An eval runner SHALL score agents with deterministic metrics (schema validity, citation validity, required fields, safety blocks) and, optionally, an `advanced`-tier judge with a rubric.
3. Eval runs SHALL record the agent version, prompt version and model, and compare with the last baseline.
4. Normal CI SHALL run evals against recorded fixtures only (no paid calls); live evals SHALL run on demand with an explicit budget.

### Requirement 12: Testability

**User story:** As a developer, I want deterministic AI tests, so that CI is fast, free and reliable.

#### Acceptance criteria

1. A `FakeLlmProvider` SHALL return scripted responses (including errors, invalid JSON and tool calls) for tests.
2. Unit and integration tests SHALL never call a paid provider.

### Requirement 13: Support for assessment agents

**User story:** As the platform, I want the engine to host the assessment agents (docs/product/agents.md) safely, so that every agent produces evidence-linked drafts that people confirm.

#### Acceptance criteria

1. Agent output schemas SHALL support evidence references (CV fact IDs, transcript segment IDs, requirement/competency IDs, policy rule IDs) and the grounding validators (Req 8.4) SHALL check them.
2. Workflows SHALL support a **critic** step that reviews drafts against their evidence and the company policy before they are stored as reviewable drafts; a failed critique SHALL trigger at most one repair, then mark the item "needs review".
3. The company policy (versioned) SHALL be passed to agents as structured input by code, never fetched or modified by an agent.
4. No agent SHALL produce the candidate score; scoring is deterministic code outside the LLM path (agents.md §3).
5. The fairness guard (Req 8) SHALL also block assessments derived from audio characteristics (tone, pitch, pace, pauses, accent) and any output naming a preferred candidate.
