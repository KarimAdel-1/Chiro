---
inclusion: always
---

# Architecture

Details: #[[file:docs/product/spec.md]] (§6 live copilot, §8 data model, §9 architecture)
Decisions and reasons: #[[file:docs/architecture/decisions.md]]
Reference-project patterns (ideas only, our own code): #[[file:docs/architecture/reference-study.md]]

## Shape

- **All TypeScript, all in Docker.** Modular monolith with three server deployables: `apps/web` (Next.js UI + REST API), `apps/realtime` (`ws` service: transcript ingest, copilot graph, push to desktop), `apps/worker` (pg-boss jobs: CV parsing, prep graph, re-transcription, analysis graph, deletion). No microservices.
- **Desktop client** `apps/desktop` (Electron, Windows first): briefing, consent gate, audio capture (system audio + mic as separate channels, or mic only in person), local recording with resumable upload, live copilot window, session record sync. A thin client: management, reports and comparison stay in the web app.
- **Stack:** PostgreSQL 17 + pgvector + RLS (also jobs and LangGraph checkpoints), SeaweedFS (S3 API) for files, Better Auth, OpenAI (LLM, embeddings, speech-to-text), LangGraph.js, Langfuse + OpenTelemetry, Resend for email (file outbox in dev, ADR-016). No Redis.
- **Hosting:** Windows server, Docker Desktop (WSL2), Cloudflare Tunnel.

## AI engine rules (`packages/ai`)

- **Every model call goes through the AI gateway.** Never import the OpenAI SDK anywhere else. The gateway routes by tier (`fast`, `balanced`, `advanced`, `small`, `embedding`, configured by env), enforces token/cost budgets _before_ calling, writes the `llm_usage` ledger, retries only errors that can recover, and validates structured output with Zod.
- **Agents are registry config** (versioned prompt, tier, tools, schemas, budgets, timeout, retries, permissions), not ad-hoc code.
- **Routing is in code.** LangGraph graphs wire plain domain functions together; LLM agents handle judgement only. Permission checks, validation and arithmetic are code.
- **Tools enforce tenant scope themselves** (they receive a `Scope`); never trust an agent to enforce permissions.
- **Context engineering:** each agent gets only the context it needs; stable prompt prefix first (for prompt caching), growing content last; summarize before handing off.
- **Speech-to-text:** desktop streams audio directly to the provider with a short-lived token minted by our API; transcript segments come to `apps/realtime`. Provider-specific formats never leak past the adapters.

## Conventions

- Every tenant-owned table has `workspace_id` (or is enforced via its parent); repositories require a workspace `Scope`; cross-workspace references are blocked with composite FKs or checks; RLS on every tenant table, including embeddings and AI usage.
- UUID primary keys, UTC timestamps.
- Approved reports and used rubric versions are immutable; changes create new versions.
- Every HTTP endpoint and WebSocket message: authenticate → authorize (membership + role + resource) → validate with Zod → tenant-scoped data access → audit sensitive actions.
- Never return storage keys or permanent media URLs; use short-lived signed URLs after authorization.
- Long-running work belongs in the worker (enqueue in the same transaction as the data it acts on), never in a request handler.
- Dependencies must pass the licence allow-list (ADR-014). Reference repositories are for ideas only: never copy code.
