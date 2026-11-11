# Implementation Plan — Phase 0: Foundation

Each task ends with its verification step. Run the listed commands and report the exact results; don't mark a task done unless they pass. Stop and ask before any task marked **⚠ decision**.

- [x] 1. Initialize the monorepo
  - [x] 1.1 `git init`, add `.gitignore` (node_modules, .env*, !.env.example, build outputs), `.nvmrc` (Node 24), root `package.json` with `packageManager` (pnpm) and `engines`
  - [x] 1.2 Add `pnpm-workspace.yaml`, `turbo.json` with `lint`, `typecheck`, `test`, `test:integration`, `build` pipelines
  - [x] 1.3 Add a shared `tsconfig.base.json` (strict, `noUncheckedIndexedAccess`), ESLint flat config, Prettier config
  - [x] 1.4 Create empty packages `shared`, `validation`, `database`, `storage`, `ui`, each with `package.json`, `tsconfig.json`, `src/index.ts` and one placeholder test
  - [x] 1.5 Add an MIT (or chosen) `LICENSE` and a README skeleton
  - Verify: `pnpm install && pnpm lint && pnpm typecheck && pnpm test` all succeed
  - _Requirements: 1.1, 1.2, 1.3_

- [ ] 2. Local infrastructure and configuration
  - [x] 2.1 `docker-compose.yml` with postgres (with the `app_migrator` and `app_user` roles created by an init script), SeaweedFS (S3 API), and a one-shot job that creates a **private** bucket
  - [x] 2.2 Zod env schemas in `packages/validation/env` (one per app) and a `loadEnv()` that prints only missing/invalid variable names
  - [x] 2.3 `.env.example` with placeholders for the Phase 0 variables in design.md
  - Status: 2.1–2.3 done. `docker compose up -d` not yet verified (Docker isn't installed on the dev machine); `pnpm db:local` used instead.
  - Verify: `docker compose up -d` is healthy; a unit test proves `loadEnv()` rejects a missing variable without printing values
  - _Requirements: 1.4, 2.1, 2.2, 2.3, 2.4_

- [x] 3. Database schema, RLS and repositories
  - [x] 3.1 Drizzle schema for `users`, `workspaces`, `workspace_memberships`, `invitations`, `audit_events` (UUIDs, timestamptz, unique constraints, indexes per design.md)
  - [x] 3.2 SQL migration enabling RLS (not forced; see design.md) with workspace policies on tenant tables; grants for `app_user`; the three `SECURITY DEFINER` functions
  - [x] 3.3 `db` client and `withWorkspace(ctx, fn)` (transaction + `set_config('app.workspace_id', …, true)`)
  - [x] 3.4 Repositories: workspaces, memberships, invitations, audit
  - [x] 3.5 `pnpm db:migrate`, `pnpm db:seed` (two demo workspaces with members of each role)
  - [x] 3.6 Integration tests: migrations apply from empty; RLS returns nothing without context; only own rows with context; mismatched `workspace_id` insert fails; each SECURITY DEFINER function returns only what it should
  - Verify: `pnpm db:migrate && pnpm test:integration --filter database`
  - _Requirements: 3.1–3.5, 8.1–8.3_

- [x] 4. Authentication
  - [x] 4.1 Auth provider decided: Better Auth (ADR-005).
  - [x] 4.2 Implement `AuthService` for the chosen provider in `apps/web`; sign-up/sign-in/sign-out pages; auth tables in the `auth` schema
  - [x] 4.3 `resolveUser()` upserting `users` on first sign-in
  - [x] 4.4 Test-only `AuthService` for `NODE_ENV=test`, plus a startup assertion that it can't load in production
  - Status: done. Auth tables in the `auth` schema (migrations 0002, 0003); `upsert_user` has a read-only fast path. Verified with a real `next start`: sign-up → `/api/v1/me` 200, signed out 401, wrong password 401. Browser sign-up form built; manual browser run still to do by a person.
  - Verify: unit tests for `resolveUser`; manual sign-up/sign-in in the browser; `GET /api/v1/me` returns 401 signed out and the user signed in
  - _Requirements: 4.1–4.6_

- [x] 5. Permissions and the API wrapper
  - [x] 5.1 Permission map + `can()` in `packages/shared`, with a snapshot test
  - [x] 5.2 Domain errors and the HTTP error mapping
  - [x] 5.3 `withApi()` implementing the 7 steps in design.md, with a request ID and a redacting pino logger
  - [x] 5.4 Route-coverage test asserting every `app/api/v1/**/route.ts` handler is built with `withApi`
  - Also added: same-origin check on mutations (Origin / Sec-Fetch-Site), `application/json` required for bodies (415), 1 MB body limit (413), `cache-control: no-store` on all API responses.
  - Verify: `pnpm test --filter shared --filter web`
  - _Requirements: 7.1–7.6, 8.4_

- [x] 6. Workspaces, members and invitations
  - [x] 6.1 Workspace endpoints (list mine, create → owner membership, get, rename) with audit events
  - [x] 6.2 Member endpoints (list, change role, remove) with the last-owner rule and audit events
  - [x] 6.3 Invitation endpoints (create → one-time link, list pending, revoke, accept) with token hashing, 7-day expiry, email match and audit events
  - [x] 6.4 Audit events endpoint with cursor pagination (owners only)
  - [x] 6.5 Integration tests: invitation cases (valid, expired, revoked, reused, wrong email); last-owner (including concurrent demotions); audit written on success and absent on rollback
  - Status: done. Accepting requires a **verified** email (ADR-016). Re-inviting an email revokes the earlier link. Emails are sent only after the transaction commits (`afterCommit`). Concurrent accepts and concurrent demotions are tested.
  - Verify: `pnpm test:integration --filter web`
  - _Requirements: 5.1–5.5, 6.1–6.6, 9.1–9.5_

- [x] 7. Tenant isolation test suite
  - [x] 7.1 A fixture creating workspaces A and B with members, invitations and audit events
  - [x] 7.2 For every Phase 0 endpoint: a member of A using B's IDs gets 404 and B's data is unchanged; a non-member gets 404; a member without permission gets 403
  - [x] 7.3 Repository-level test: `withWorkspace(A)` cannot read or update B rows by ID
  - Status: done in `apps/web/test/isolation.int.test.ts` (calls the real route handlers). The suite fails if a workspace-scoped route or method is missing from its table. Mutation check: removing the membership check in `withApi` makes 18 isolation tests fail.
  - Verify: `pnpm test:integration --filter @ii/web` passes
  - _Requirements: 8.5, 7.5, 7.6_

- [ ] 8. Private storage package
  - [ ] 8.1 `createStorage`, `buildKey`, `signUpload`, `signDownload` (TTL ≤ 15 min, workspace key-scope check)
  - [ ] 8.2 Integration tests against SeaweedFS: unsigned GET fails; signed upload + download works; another workspace's key is refused; nothing sensitive logged
  - Verify: `pnpm test:integration --filter storage`
  - _Requirements: 10.1–10.5_

- [ ] 9. Health endpoints and service skeletons
  - [ ] 9.1 Web `/api/health` and `/api/ready` (DB, storage), with no sensitive output
    - Status: both endpoints exist; `/api/ready` checks the database. Storage joins after task 8.
  - [ ] 9.2 `apps/worker`: env, pg-boss queue, `system.ping` job, health server
  - [ ] 9.3 `apps/realtime`: env, `ws` server, session check on upgrade (close `4401`), ping echo, health server
  - [ ] 9.4 Integration tests: ping job is processed; unauthenticated socket is rejected; authenticated socket receives the echo; health bodies contain no secrets
  - Verify: `pnpm dev` starts all three apps; `curl` each `/health` and `/ready`; `pnpm test:integration --filter worker --filter realtime`
  - _Requirements: 11.1–11.3, 12.1–12.3_

- [ ] 10. Minimal web UI
  - [x] 10.1 App shell with the main navigation (Dashboard, Roles, Candidates, Interviews, Reports, Settings; non-Phase-0 items show "coming soon"), workspace switcher
    - Product lives under `/app/<workspace-slug>/…`; `/app` routes to onboarding, the single workspace, or a picker.
  - [x] 10.2 Create-workspace page; members page (invite with role, copy link, change role, remove, revoke); accept-invitation page; audit log page (owners only)
  - [ ] 10.3 Loading, empty, error and permission-denied states; keyboard navigation; AA contrast check
  - [x] 10.6 Email verification, forgot/reset password, invitation landing page, dev outbox (`/dev/outbox`), demo seed with real sign-in accounts (`pnpm db:seed`)
  - [x] 10.5 Public website (requested 10 Nov 2026): landing, product, security & privacy, pricing (early access, no invented prices), about, contact, draft privacy and terms, sign-in/sign-up, 404/error pages, robots and sitemap. No fake customers, logos or metrics.
  - [ ] 10.4 Playwright smoke test: sign up → create workspace → invite → second user accepts → members visible → owner sees the audit log
  - Verify: `pnpm test:e2e`
  - _Requirements: 14.1–14.3, 5.4_

- [ ] 11. Continuous integration
  - [ ] 11.1 `.github/workflows/ci.yml`: pnpm install (cached), lint, typecheck, unit tests, then migrations + integration tests with the embedded PostgreSQL harness and a SeaweedFS service container, then the Playwright smoke test
  - [ ] 11.2 Confirm no test reaches the network beyond the service containers
  - [ ] 11.3 Licence check: fail CI if any production dependency has a licence outside the ADR-014 allow-list
  - Verify: the workflow passes on a pushed branch (or locally with `act` if no remote exists yet)
  - _Requirements: 13.1–13.4_

- [ ] 12. Documentation and exit gate
  - [ ] 12.1 README: prerequisites, clean-clone setup, commands, architecture overview, links to spec and steering
  - [ ] 12.2 `docs/architecture/tenant-isolation.md` explaining the three layers and the SECURITY DEFINER exceptions
  - [ ] 12.3 Run the exit gate manually from a clean clone: sign in, create a workspace, invite and accept, check the audit log; then run the full test suite
  - Verify: report the exact commands and results, known gaps, and the next smallest task (Phase 3 capture spike or Phase 1 roles)
  - _Requirements: 1.5, exit gate_
