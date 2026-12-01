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

- [x] 2. Local infrastructure and configuration
  - [x] 2.1 `docker-compose.yml` with postgres (with the `app_migrator` and `app_user` roles created by an init script), SeaweedFS (S3 API), and a one-shot job that creates a **private** bucket
  - [x] 2.2 Zod env schemas in `packages/validation/env` (one per app) and a `loadEnv()` that prints only missing/invalid variable names
  - [x] 2.3 `.env.example` with placeholders for the Phase 0 variables in design.md
  - Status: 2.1–2.3 done. `docker compose up -d` not yet verified (Docker isn't installed on the dev machine); `pnpm db:local` + `pnpm storage:local` used instead. 11 Nov 2026: the bucket one-shot (`storage-init`) was missing from compose and has been added; images pinned (`seaweedfs:4.53`, `aws-cli:2.40.1`). Verified 12 Nov 2026 on Docker Desktop 4.99 (Docker 29.9.3, WSL 2, VM capped at 3 GB): `docker compose up -d` → postgres healthy, seaweedfs healthy, `storage-init` exits 0 ("make_bucket: interview-intelligence") and is idempotent on a second run; unsigned requests to the bucket get 403; migrations and seed apply; all three apps report `/ready` 200 on these services; demo sign-in 200; `pnpm test:integration` in CI mode against these containers 100/100. Fix found on the way: the SeaweedFS health check used `localhost`, which resolves to `::1` in that image while SeaweedFS listens on IPv4 only, so the container was never "healthy" and `storage-init` never ran. Now `127.0.0.1`.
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
  - Status: done. Auth tables in the `auth` schema (migrations 0002, 0003); `upsert_user` has a read-only fast path. Verified with a real `next start`: sign-up → `/api/v1/me` 200, signed out 401, wrong password 401. Browser sign-up form built. Since 11 Nov 2026 the Playwright smoke test (task 10.4) exercises sign-up, email confirmation and sign-in in a real browser (Edge); a person still hasn't run it by hand.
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

- [x] 8. Private storage package
  - [x] 8.1 `createStorage`, `buildKey`, `signUpload`, `signDownload` (TTL ≤ 15 min, workspace key-scope check)
  - [x] 8.2 Integration tests against SeaweedFS: unsigned GET fails; signed upload + download works; another workspace's key is refused; nothing sensitive logged
  - Status: done (11 Nov 2026, Kiro). AWS SDK v3 (Apache-2.0, pinned). Upload URLs sign `content-length`, so a larger body is refused (tested). Key scoping also has a fast-check property test. Without Docker, tests start a throwaway SeaweedFS 4.53 from `.tools/seaweedfs/` (`pnpm storage:local` runs one for dev; `pnpm storage:init` creates the private bucket). `docker-compose.yml` gained the `storage-init` one-shot that 2.1 described. `infra/seaweedfs/s3.json` identity gained `Admin` (needed to create the bucket).
  - Verify: `pnpm test:integration --filter storage`
  - _Requirements: 10.1–10.5_

- [x] 9. Health endpoints and service skeletons
  - [x] 9.1 Web `/api/health` and `/api/ready` (DB, storage), with no sensitive output
  - [x] 9.2 `apps/worker`: env, pg-boss queue, `system.ping` job, health server
  - [x] 9.3 `apps/realtime`: env, `ws` server, session check on upgrade (close `4401`), ping echo, health server
  - [x] 9.4 Integration tests: ping job is processed; unauthenticated socket is rejected; authenticated socket receives the echo; health bodies contain no secrets
  - Status: done (11 Nov 2026, Kiro). pg-boss 12 uses its own `pgboss` schema, created by the bootstrap SQL and owned by `app_user` (the app role has no database-wide `CREATE`). Realtime verifies sessions by calling the web app's `GET /api/v1/me` with the caller's cookie (`SessionVerifier` interface; fails closed on error/timeout), refuses foreign browser `Origin`s (403), validates every frame with Zod and serves health on the same port. Bug found during the manual check and fixed: the handshake completed before verification, so a message sent on `open` was dropped; now verification happens first (regression test with a slow verifier). Verified manually: all six `/health` + `/ready` return 200 under `pnpm dev`; web `/ready` returns 503 `storage:false` with storage stopped; demo owner's real session gets `pong`, no/forged cookie gets 4401.
  - Verify: `pnpm dev` starts all three apps; `curl` each `/health` and `/ready`; `pnpm test:integration --filter worker --filter realtime`
  - _Requirements: 11.1–11.3, 12.1–12.3_

- [x] 10. Minimal web UI
  - [x] 10.1 App shell with the main navigation (Dashboard, Roles, Candidates, Interviews, Reports, Settings; non-Phase-0 items show "coming soon"), workspace switcher
    - Product lives under `/app/<workspace-slug>/…`; `/app` routes to onboarding, the single workspace, or a picker.
  - [x] 10.2 Create-workspace page; members page (invite with role, copy link, change role, remove, revoke); accept-invitation page; audit log page (owners only)
  - [x] 10.3 Loading, empty, error and permission-denied states; keyboard navigation; AA contrast check
    - Status: done (11 Nov 2026, Kiro). Added in-shell `loading.tsx` (status region, calm placeholders) and `error.tsx` (digest only) under `/app/[workspace]`; empty and permission-denied states already existed (members, invitations, audit). `<main>` got `tabIndex={-1}` so "Skip to content" moves focus. `apps/web/src/lib/contrast.test.ts` checks every text token against canvas/surface/white and the soft tones at ≥ 4.5:1 (31 checks, all pass). `tests/e2e/keyboard.spec.ts`: first Tab = visible skip link → focus in `<main>` → main nav reachable by Tab with a visible outline → Enter navigates. Automated checks are not a full WCAG review (needs manual testing with assistive technology).
  - [x] 10.6 Email verification, forgot/reset password, invitation landing page, dev outbox (`/dev/outbox`), demo seed with real sign-in accounts (`pnpm db:seed`)
  - [x] 10.5 Public website (requested 10 Nov 2026): landing, product, security & privacy, pricing (early access, no invented prices), about, contact, draft privacy and terms, sign-in/sign-up, 404/error pages, robots and sitemap. No fake customers, logos or metrics.
  - [x] 10.4 Playwright smoke test: sign up → create workspace → invite → second user accepts → members visible → owner sees the audit log
    - Status: done (11 Nov 2026, Kiro). `tests/e2e/smoke.spec.ts`; the invitee confirms their email through `/dev/outbox`, so it runs against `next dev` with `EMAIL_PROVIDER=outbox`. Also checks that the interviewer can't see the audit log. Serial workers plus a signed-out warm-up, because `next dev` compiles each route on first visit (up to ~100 s on the dev machine's disk). Result: `pnpm test:e2e` → 2 passed (1.1 min warm, Edge via `PW_CHANNEL=msedge`).
  - Verify: `pnpm test:e2e`
  - _Requirements: 14.1–14.3, 5.4_

- [x] 11. Continuous integration
  - [x] 11.1 `.github/workflows/ci.yml`: pnpm install (cached), lint, typecheck, unit tests, then migrations + integration tests with the embedded PostgreSQL harness and a SeaweedFS service container, then the Playwright smoke test
    - Three jobs: `checks` (format, lint, typecheck, unit, licences), `integration` (pgvector/pg17 service + SeaweedFS 4.53 started with `docker run`, since service containers can't take a command; `REQUIRE_STORAGE=1` so storage tests can't silently skip), `e2e` (`pnpm db:bootstrap`, per-run `BETTER_AUTH_SECRET` from `openssl`, `next dev`, Playwright Chromium, report uploaded on failure). Images pinned. The CI-only harness branches (`TEST_SUPERUSER_DATABASE_URL`, `TEST_STORAGE_*`) were run locally: 98/98 pass.
  - [x] 11.2 Confirm no test reaches the network beyond the service containers
    - Enforced, not just checked: `@ii/shared/testing/no-network` is a setup file in every Vitest config and throws on any non-loopback socket (fetch included). It has its own tests. The full suite passes with it on.
    - > **Later change (17 Nov 2026):** `packages/ui/vitest.config.ts` (jsdom component tests, spec 06 task 12.3) was added without this setup file, so those tests run without the guard. They make no network calls, but the guard doesn't prove it there.
  - [x] 11.3 Licence check: fail CI if any production dependency has a licence outside the ADR-014 allow-list
    - `pnpm licenses:check` (`infra/ci/check-licenses.mjs`, SPDX AND/OR aware): 133 production packages pass; ADR-017 exceptions by name. Removing the `gsap` exception makes it exit 1 (checked). The two findings (`sharp`'s LGPL libvips binaries, `caniuse-lite` CC-BY-4.0) were resolved in ADR-021: sharp removed, caniuse-lite accepted by name (task 13.9).
  - Verified on GitHub Actions (12 Nov 2026), read through the GitHub MCP server. Run 1 (`7a9cc2c`) failed in all three jobs at `pnpm install` (`ERR_PNPM_IGNORED_BUILDS` for `@embedded-postgres/linux-x64`; only the Windows variant was allowed). Run 2 (`3962bf8`, [run 43191027297](https://github.com/KarimAdel-1/Chiro/actions/runs/43191027297)): all three jobs succeeded: checks 1m14s, integration 1m24s, Playwright smoke 2m13s.
  - Verify: the workflow passes on a pushed branch (or locally with `act` if no remote exists yet)
  - _Requirements: 13.1–13.4_

- [x] 12. Documentation and exit gate
  - [x] 12.1 README: prerequisites, clean-clone setup, commands, architecture overview, links to spec and steering
  - [x] 12.2 `docs/architecture/tenant-isolation.md` explaining the three layers and the SECURITY DEFINER exceptions
    - Lists **four** SECURITY DEFINER functions: the three in this design plus `app.upsert_user` (first sign-in, task 4.3).
  - [x] 12.3 Run the exit gate manually from a clean clone: sign in, create a workspace, invite and accept, check the audit log; then run the full test suite
    - Status: done (11 Nov 2026, Kiro). Nothing is committed yet, so the "clean clone" was a fresh copy of exactly what git would commit (`git ls-files --cached --others --exclude-standard`: 328 files, no `.env`, `.pgdata` or `.tools`) in a temp folder, set up only from the README: `pnpm install --frozen-lockfile`, `.env` from `.env.example` with a new secret, `pnpm db:local` on 5434, `pnpm storage:local` + `storage:init`, `pnpm db:seed`, `pnpm dev`. Results: format, lint 8/8, typecheck 8/8, unit 110, integration 98, licences 133 packages; all four `/ready` endpoints 200; `pnpm test:e2e` 2 passed (the exit-gate flow plus keyboard); demo owner sign-in works. Temp folder deleted afterwards.
    - Known gaps: no GitHub Actions run yet (needs a push); `docker compose up -d` still unverified (no Docker on the dev machine). The licence findings were resolved later (task 13.9). Both other gaps were closed on 12 Nov 2026: the first green CI run is recorded under task 11 and the Docker check under task 2.
    - Next smallest task: Phase 1a AI engine (spec 02) or the Phase 3 capture spike. Specs for phases 1, 2, 3, 5 and 6 still need writing (hackathon.md).
  - Verify: report the exact commands and results, known gaps, and the next smallest task (Phase 3 capture spike or Phase 1 roles)
  - _Requirements: 1.5, exit gate_

- [x] 13. Follow-up fixes from the Phase 0 run (12 Nov 2026, owner asked to fix every problem met so far)
  - [x] 13.1 Concurrent first sign-ins of a new user raised `users_email_unique` inside `app.upsert_user`, shown as "email linked to a different account". Migration `0004_upsert_user_concurrent_first_sign_in.sql` retries only when the same identity won the race; a different identity with the same email is still refused. `packages/database/src/upsert-user-race.int.test.ts` (20 parallel calls × 5 rounds) failed before the fix and passes after. Applied to the local dev database (function replaced, no data changed). _Req 4.3_
    - > **Later change (14 Nov 2026):** the race test still failed once in a full run (deadlock 40P01 on PostgreSQL 17). Migration `0011_upsert_user_advisory_lock.sql` serialises first sign-ins of the same email with a transaction-scoped advisory lock (see `docs/kiro/dev-log.md`, 14 Nov, spec 02 task 8 entry).
  - [x] 13.2 Realtime refused the first socket after a cold start (3 s session check vs. a slow first `/api/v1/me` compile). `REALTIME_SESSION_CHECK_TIMEOUT_MS` (Zod-validated, 100–60 000); default 3 s in production, 30 s in development; still fails closed. Unit tests in `apps/realtime/test/env.test.ts`. Verified from a cold start: demo owner got `pong` in 1.5 s. _Req 12.1_
  - [x] 13.3 `pnpm storage:init` failed when run straight after `pnpm storage:local`. It now retries for 60 s, then exits 1 with a clear message. Verified both ways (ready after 11 s; clean failure with storage down). _Req 10_
  - [x] 13.4 Storage integration harness: picks a block of free ports (HTTP + gRPC) so it can't collide with a running dev SeaweedFS, and waits until a test upload succeeds, not just until the bucket exists. 2 of 2 runs passed afterwards; the collision is the likely cause of the one earlier failure, not proven. _Req 10.4_
  - [x] 13.5 E2E stability:
    - The warm-up signs in (one reusable throwaway account), so signed-in pages compile before the specs run.
    - `pnpm dev:e2e` turns Turbopack's persistent dev cache off (`NEXT_DEV_FS_CACHE=0`); CI's e2e job does the same.
    - Sign-up is rate-limited to 5/min per IP: the limit is kept; the `signUp` helper waits out the window when the app shows its own "Too many attempts" message.
    - Timeouts back to normal (60 s per navigation, 30 s per check).
    - Result: 5 of 5 E2E runs passed. _Req 14, 5.4_
  - [x] 13.6 `tests/` gained `lint` and `typecheck` scripts (ESLint allows browser globals there, for `page.evaluate`).
  - [x] 13.7 design.md now lists all four SECURITY DEFINER functions.
  - [x] 13.8 One full run of every check after 13.4 (run 12 Nov 2026 after a Kiro restart fixed the terminal): format ✓, lint 9/9, typecheck 9/9, unit 113 (realtime 9, validation 12, database 10, shared 11, storage 24, web 47), integration 100 (worker 3, realtime 7, storage 6, web 64, database 20), licences 128 packages with no warnings, E2E 2 passed in each of 2 runs (1.2 and 1.6 min) against `pnpm dev:e2e`.
  - [x] 13.9 Licence findings resolved (ADR-021, owner's decision 12 Nov 2026). **sharp removed:** `pnpm-workspace.yaml` overrides `"sharp:optional": "-"`; `apps/web/next.config.ts` sets `images: { unoptimized: true }`; the logo now uses a pre-sized 128 px copy (`chiro-mark-128.png`, 27 KB, instead of the 166 KB master). Verified: no sharp in the lockfile, Next.js can't resolve it, the logo is served (200, 27 380 bytes). **caniuse-lite accepted** by name (CC-BY-4.0 data used by Next.js's build tools), credited in `THIRD_PARTY_NOTICES.md`. The check no longer has any "proposed" exceptions; a returning sharp would fail it. _Req 13.4_
  - Root cause of the slow dev server (not a code bug): only 0.6–1.3 GB of 7.8 GB RAM free while the dev server runs, plus Defender real-time scanning. After the owner excluded the repo from Defender (12 Nov 2026), a cold start of the 6-page measurement dropped from 147 s to 81 s (same conditions: dev cache on, `.next` cleared).
  - Verify: `pnpm format:check && pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm licenses:check`, then `pnpm dev:e2e` + `pnpm test:e2e`
