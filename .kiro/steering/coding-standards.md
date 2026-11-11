---
inclusion: always
---

# Coding standards

- TypeScript `strict` everywhere; no `any` without a comment explaining why.
- Validate every external boundary with Zod: HTTP bodies/params, WebSocket messages, LLM output, parsed CV data, env vars (fail fast on startup).
- Keep modules small with explicit interfaces; no speculative abstractions or unused dependencies.
- Errors: typed domain errors; user-facing messages are safe and actionable; never leak stack traces, secrets or candidate content.
- Background jobs are idempotent and retryable; record attempt counts and safe error codes.
- Secrets only in env vars; `.env.example` holds placeholders only.

## Tests

- Unit tests for permission helpers, tenant scoping, state transitions, rubric immutability, rating confirmation rules, suggestion validation and the safety filter.
- Integration tests include at least one cross-workspace access test per new resource type.
- AI features use recorded fixtures; tests never call paid providers.
- Playwright E2E for the core journey.

## Working agreement for Kiro tasks

- Inspect existing code before editing; state the files and migrations you will change.
- Implement the smallest complete vertical slice, with tests.
- Run lint, typecheck and tests; report the exact commands and results. Never claim a check passed without running it.
- Stop and ask before destructive migrations, enabling paid providers, or changing security boundaries.
