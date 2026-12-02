# Kiro dev log

Evidence of how Kiro was used to build Chiro (Kiroween 2026; earlier names: Kivra, Kiviro). One entry per meaningful step:
what was asked, which Kiro feature (spec, steering, hook, MCP, PBT, custom agent, Crew, power,
IDE/CLI/Web), what came out, what went wrong, and what we learned. Screenshots go in `media/`.

## Work done outside Kiro

Everything else in this log was built with Kiro. This work was not, and the dated entries below mark it "Done outside Kiro" too:

- **Before Kiro credits were available:** the first commit (11 Nov 2026, 279 files) with the public website, the first `/app` screens, and spec 01 tasks 1 to 7 (monorepo, local infrastructure, database and row-level security, authentication, permissions, workspaces and members, the tenant isolation suite). Kiro's entries start at spec 01 task 8.
- **Renaming the product to Chiro** (29 Nov 2026).
- **The pixel-bat logo and the light Kiroween touches** (29 Nov 2026).
- **Testing with real interview recordings and browser checks** (from 29 Nov 2026).
- **Fixing the bugs those runs and the CI runs turned up** (29 Nov to 2 Dec 2026).
- **Adding the interface languages** (Arabic, French, German and Spanish beside English, with right-to-left layout for Arabic).
- **Deploying the app** to a server at chiro.cam (1 to 2 Dec 2026).

## Entries

<!-- Add dated entries below, newest last. -->

### 2026-11-11 · Spec 01 (foundation), tasks 8–9: private storage, worker and realtime skeletons

- **Asked:** finish the open tasks in `.kiro/specs/01-foundation/tasks.md`, starting with storage, health endpoints and the worker/realtime skeletons.
- **Kiro features:** spec-driven execution (task by task against `design.md`, boxes ticked with a status note); steering (`architecture.md`, `coding-standards.md`, `safety-and-privacy.md` shaped the choices: deny by default, no logged content, pinned Apache/MIT dependencies); property-based testing (fast-check) for storage key scoping; Kiro ran the IDE agent's terminal for every check.
- **What came out:**
  - `packages/storage`: `buildKey`, `assertKeyInScope`, `createStorage().signUpload/signDownload/ping/ensureBucket` (AWS SDK v3, TTL ≤ 900 s, upload size signed). 24 unit tests (including a fast-check property: a built key is always in scope for its workspace and never for another) and 6 integration tests against a **real SeaweedFS 4.53** started by the test harness (unsigned GET refused, signed round trip, oversize upload refused, cross-workspace key refused, nothing logged).
  - `apps/worker`: pg-boss 12 in its own `pgboss` schema, `system.ping`, `/health` + `/ready` (database, queue). 3 integration tests.
  - `apps/realtime`: `ws` on `/ws`, session check before the handshake (4401), Origin check (403), Zod-validated frames, ping → pong, `/health` + `/ready` on the same port. 6 unit + 7 integration tests.
  - Web `/api/ready` now checks storage too. `@ii/shared/health-server` is shared by worker and realtime.
- **What went wrong and how it was fixed:**
  - Docker isn't installed on the dev machine, so Kiro downloaded the SeaweedFS Windows binary (MD5 checked against the release) into git-ignored `.tools/` and taught the test harness to start it on random ports. A first run failed because `weed` needs its `-dir` to exist.
  - The dev SeaweedFS refused to create the bucket: the S3 identity lacked `Admin`. Port 9333 was taken by another program, so `pnpm storage:local` moves SeaweedFS's internal ports to 19333+.
  - **Real bug caught by the manual end-to-end check, not by the first tests:** realtime completed the WebSocket handshake before the session lookup finished, so a `ping` sent on `open` reached a socket with no handler and was silently dropped. The fake verifier in the tests answered instantly and hid the race. Fixed by verifying first, then upgrading; added a regression test with a 300 ms verifier.
  - In dev, the web app's first `/api/v1/me` compile takes ~13 s, longer than the verifier's 3 s timeout, so the first socket after a cold start is refused (fails closed). Dev-only; noted in the README.
- **Verification (exact commands):** `pnpm lint` (8/8), `pnpm typecheck` (8/8), `pnpm test` (75 tests), `pnpm test:integration` (database 18, web 64, storage 6, worker 3, realtime 7 = 98), `pnpm format:check`. Manual: `pnpm db:local` + `pnpm storage:local` + `pnpm dev`, then all six `/health` and `/ready` endpoints return 200; web `/ready` returns 503 `{"storage":false}` with storage stopped; demo owner's session gets `pong`, no or forged cookie gets 4401.

### 2026-11-11 · Spec 01, tasks 10–12: UI states, E2E smoke, CI, docs and the Phase 0 exit gate

- **Asked:** same request: finish spec 01 (CI, docs, exit gate). 10.3/10.4 were also open and CI needs the smoke test, so they were done first.
- **Kiro features:** spec-driven execution (each task ticked with a status note and exact results; task 2 deliberately left open because `docker compose` couldn't be run); steering (`ui.md`: reuse `Panel`, don't redesign; `architecture.md`/ADR-014 for the licence gate); Kiro's agent ran Playwright through the terminal against the live dev server.
- **What came out:**
  - In-shell `loading.tsx` and `error.tsx` for `/app/[workspace]`; `<main tabIndex={-1}>` so the skip link moves focus. A WCAG contrast test over the real design tokens (31 pairs, all ≥ 4.5:1).
  - `tests/e2e/smoke.spec.ts` (sign up → workspace → invite → invitee confirms email via `/dev/outbox` → accepts → owner sees member and audit log; interviewer can't see the audit log) and `tests/e2e/keyboard.spec.ts`.
  - `@ii/shared/testing/no-network`: a Vitest setup file in every package that throws on any non-loopback connection, with its own tests. Task 11.2 is now enforced by code, not by a review.
  - `infra/ci/check-licenses.mjs` (`pnpm licenses:check`), `pnpm db:bootstrap`, and `.github/workflows/ci.yml` (checks, integration on pg17 + SeaweedFS, e2e).
  - `docs/architecture/tenant-isolation.md`; README setup, commands and layout updated.
- **What went wrong and how it was fixed:**
  - The smoke test failed four times for one root cause: `next dev` compiles each route on first visit, up to ~100 s on this disk (Turbopack's slow-filesystem warning). A signed-out warm-up can't pre-compile signed-in pages (the proxy redirects first). Fixes: warm-up global setup, generous navigation/expect timeouts (waits end as soon as the UI is ready), and `workers: 1`, because two parallel specs made one dev server compile twice. A production build would avoid compiling but can't be used: production correctly refuses the dev email outbox the test depends on.
  - The first keyboard test assumed focus starts at the top after a client-side navigation; it doesn't. The test now starts from a fresh page load. It also looked for "Settings" in the top nav, which lives in the account menu.
  - **Licence finding:** the new gate found two production licences outside ADR-014, both via Next.js: `sharp`'s libvips binaries (LGPL-3.0) and `caniuse-lite` (CC-BY-4.0). They are listed as _proposed_ exceptions (warning) for the product owner to decide, not silently allowed.
  - The design listed three SECURITY DEFINER functions; the code has four (`app.upsert_user` too). The new doc lists all four.
- **Exit gate:** nothing is committed yet, so a "clean clone" was simulated by copying exactly what git would commit (328 files, no `.env`/`.pgdata`/`.tools`) into a temp folder and following only the README. `pnpm install --frozen-lockfile`, format, lint 8/8, typecheck 8/8, unit 110, integration 98, licences 133 packages, all `/ready` 200, `pnpm test:e2e` 2 passed, demo sign-in works. The temp folder was deleted.
- **Not verified:** a real GitHub Actions run (needs a push; waiting for the owner) and `docker compose up -d` (no Docker on this machine).

### 2026-11-12 · Spec 01, task 13: fixing every problem met during Phase 0

- **Asked:** "any problem you faced, fix it before moving forward". Kiro listed them first (slow dev server, warm-up, realtime cold start, `storage:init` timing, an unexplained `CONFLICT` error in the web log, a design.md mismatch) and worked through them, recording each as task 13.x in the spec.
- **Kiro features:** spec-driven execution (a new task group 13 in `.kiro/specs/01-foundation/tasks.md` with requirement references); Kiro read Next.js 16's bundled docs (`node_modules/next/dist/docs`) as `apps/web/AGENTS.md` requires, instead of guessing config options; regression tests written to fail before each fix.
- **What came out:**
  - **A real security-relevant bug, found by chasing a log line:** concurrent first sign-ins of a brand-new user collided on the `users.email` unique index inside `app.upsert_user`, and the user was told their email was "linked to a different account". Migration 0004 retries only when the same identity won the race and keeps refusing a different identity with the same email (accounts are never merged). A 20-way concurrency test reproduced it and now passes.
  - Realtime session-check timeout is configurable (3 s production, 30 s dev, fails closed). Cold start now gets `pong` in 1.5 s instead of 4401.
  - `storage:init` waits for storage; the storage test harness avoids port collisions and waits for a real write.
  - E2E: signed-in warm-up, `pnpm dev:e2e` (dev cache off), sign-up rate-limit handling that keeps the limit, normal timeouts. 5 of 5 E2E runs passed.
- **Measurements behind the dev-server decision (6 signed-in pages from a cleared `.next`):** cache on, cold: 147 s; cache off, cold: 115 s; cache on, warm restart: 124 s. On this machine the persistent cache didn't help, and its background writes and compaction ("Finished filesystem cache database compaction in 63 s") stalled requests to pages that were already compiled. Free RAM was 0.6–1.3 GB of 7.8 GB. Defender real-time scanning was on; the owner has since added the repo to its exclusions (not yet re-measured).
- **What went wrong:**
  - The E2E runs also hit the app's own sign-up rate limit (5/min per IP): warm-up plus four test users made a sixth sign-up get 429. Kiro kept the limit and changed the tests instead.
  - One storage integration failure and two web unit-test timeouts appeared in a full run while the machine was under memory pressure. The web tests passed 47/47 on rerun with no change; the storage harness was hardened (13.4).
  - Kiro edited files in the same batch as a running test command once, which made one result unreliable; it reran the check separately.
  - At the end of the session the IDE's terminal stopped executing commands (even `node -v` returned nothing and a probe file was never written), so the final full run (13.8) is still open.
- **Verification so far:** all unit and integration suites passed in runs during the session (unit 113, integration 100); E2E 5/5. The single full run after the last change is pending (13.8).

### 2026-11-12 · Spec 01, tasks 13.8–13.9: licence findings resolved, final full run

- **Asked:** "do we need these two licences?" (sharp's LGPL image binaries and caniuse-lite), then finish everything open before moving on. The owner excluded the repo from Windows Defender and restarted Kiro, which fixed the stuck terminal.
- **Kiro features:** spec-driven execution (tasks 13.8 and 13.9 ticked with results); an ADR (ADR-021) for the decision; Kiro checked Next.js 16's bundled docs (`images.unoptimized`, sharp's role) and pnpm's current settings docs (`overrides` with `"sharp:optional": "-"`, which replaces the deprecated `ignoredOptionalDependencies`) instead of guessing; steering updated (`ui.md` now points at the pre-sized logo and says to pre-size new images).
- **What came out:**
  - **sharp removed.** Next.js only needed it to resize the logo. `pnpm-workspace.yaml` skips it, `next.config.ts` serves images as-is, and the logo uses a new 128 px copy (27 KB instead of the 166 KB master; checked visually against the master). The lockfile has no sharp package and Next.js can't resolve it.
  - **caniuse-lite accepted** by name in ADR-021 (build-time data Next.js can't do without; CC-BY-4.0 needs only credit), credited in the new `THIRD_PARTY_NOTICES.md` (with Geist and GSAP).
  - The licence check now passes 128 packages with no "proposed" warnings; a returning sharp would fail CI.
- **Measured:** with Defender excluding the repo, a cold dev-server start (6 signed-in pages, `.next` cleared, dev cache on) took 81 s instead of 147 s.
- **What went wrong:** the IDE terminal stopped running commands at the end of the previous session (a probe file was never written); a Kiro restart fixed it. One inline `node -e` check was refused by Kiro's command parser; Kiro used a simpler check instead (grep the script and run the gate).
- **Final full run (task 13.8):** format ✓, lint 9/9, typecheck 9/9, unit 113, integration 100, licences 128 packages, E2E 2/2 in each of two runs (1.2 and 1.6 min). All dev processes stopped afterwards.

### 2026-11-12 · Push and Docker setup

- **Asked:** push the Phase 0 work, and install Docker so `docker compose up -d` (task 2) can be verified.
- **Kiro features:** Kiro ran the commit and push through its terminal; before committing it scanned the 92 files for API-key and private-key patterns and for the real `BETTER_AUTH_SECRET` (0 hits); Kiro's safety policy blocked the elevated `wsl --install` (a system-level Windows change), so the install steps were handed to the owner instead of worked around.
- **Done:** before committing, Kiro scanned the 92 files for API-key and private-key patterns and for the real `BETTER_AUTH_SECRET` from `.env` (0 hits), then committed `7a9cc2c` "Phase 0 foundation complete (spec 01, built with Kiro)" on `main` and pushed it (`3cd6a9f..7a9cc2c`). An earlier note said no remote was configured; that was wrong (`origin` → `github.com/KarimAdel-1/Kivra`).
- **Not yet verified:** the CI run. The repository is private and the `gh` CLI isn't installed, so GitHub's API returns 404 without credentials.
- **Docker:** Windows 11 Pro has the hypervisor running, but WSL isn't installed. Kiro's attempt to run `wsl --install` elevated as administrator was blocked by Kiro's safety policy (system-level Windows feature change), so the install was handed to the owner with exact steps.

### 2026-11-12 · MCP: GitHub server for reading CI

- **Asked:** set up a GitHub MCP server so Kiro can check the CI run (the repo is private and the `gh` CLI isn't installed).
- **Kiro features:** MCP (`.kiro/settings/mcp.json`, workspace level, committed); Kiro's `introspect` agent checked the current kiro.dev docs for remote-server syntax and secret handling before anything was written.
- **Designed:** GitHub's hosted MCP server (`https://api.githubcopilot.com/mcp/`), limited to the `actions`, `repos` and `pull_requests` toolsets, in **read-only** mode (`X-MCP-Readonly`), so Kiro can read workflow runs and job logs but can't re-run or change anything. Only `actions_list`, `actions_get` and `get_job_logs` would be auto-approved. The token comes from a `GITHUB_MCP_TOKEN` user environment variable via `${GITHUB_MCP_TOKEN}`, so the committed file holds no secret. The token is a fine-grained PAT scoped to this one repository with read-only permissions.
- **What went wrong:** Kiro's own permission rules block the agent from writing under `.kiro/settings/` (MCP configs can grant new tools, so a person must create them). Kiro didn't work around the block; the owner creates the file from the provided content. An earlier version of this entry said the file had been written; it hadn't, and this entry was corrected.
- **Learned:** per the Kiro docs, GitHub doesn't support dynamic OAuth client registration and the IDE only supports public OAuth clients, so a PAT in a header is the documented working path. Kiro asks once to approve the environment variable before expanding it.
- **Helper for the owner:** `infra/dev/setup-github-mcp.ps1`, which the owner runs: it reads the token with hidden input, checks it against the GitHub API, stores it in `GITHUB_MCP_TOKEN` (user scope, never printed or written to a file), and creates `.kiro/settings/mcp.json` if it doesn't exist. Kiro syntax-checked the script and its embedded JSON without running it.
- **Status:** waiting for the owner to run the script and restart; the first CI check follows.

### 2026-11-12 · First CI run read through MCP; Docker verified (task 2 closed)

- **Asked:** after the restart, check CI, verify `docker compose`, then commit, push and shut everything down.
- **Kiro features:** MCP (the read-only GitHub server; Kiro loaded `actions_list` and `get_job_logs` on demand and read the failed run without the `gh` CLI); spec-driven execution (task 2 ticked with results).
- **CI run 1 (commit `7a9cc2c`) failed, all three jobs at `pnpm install`:** `ERR_PNPM_IGNORED_BUILDS: @embedded-postgres/linux-x64`. `pnpm-workspace.yaml` only allowed the Windows variant's build script, so it passed locally and failed on Linux runners. Fix: allow `@embedded-postgres/linux-x64` too. Learned: a Windows-only machine can't catch platform-specific install policy; CI is the first Linux run.
- **Docker:** WSL 2 + Docker Desktop 4.99 installed by the owner (admin steps), VM capped at 3 GB via `~/.wslconfig` (Kiro wrote it). `docker compose up -d` first failed: SeaweedFS never became healthy, so the bucket one-shot never ran. Kiro listed the container's sockets and found SeaweedFS listens on IPv4 only while `localhost` resolves to `::1` in that image. The health check now uses `127.0.0.1`. After that: all services healthy, private bucket created (unsigned access 403), idempotent re-run, migrations and seed applied, all `/ready` endpoints 200, integration suite 100/100 against the containers.
- **Secrets:** the GitHub token lives only in the `GITHUB_MCP_TOKEN` user environment variable; `.kiro/settings/mcp.json` references it and was checked to contain no token before committing.
- **CI run 2 (`3962bf8`): all three jobs green**, checked through the MCP server: checks (format, lint, typecheck, unit, licences) 1m14s, integration on pg17 + SeaweedFS 1m24s, Playwright smoke 2m13s. Spec 01 now has no open tasks.

### 2026-11-12 · Agent hooks (hackathon.md toolbox item 3)

- **Asked:** create the agent hooks listed in `.kiro/steering/hackathon.md` and log each one.
- **Kiro features:** agent hooks (created with Kiro's hook tool as v2 JSON in `.kiro/hooks/`); the `introspect` sub-agent checked the kiro.dev hook docs for the stdin payload and exit-code rules first.
- **What came out (7 hooks):**

  | Hook (`.kiro/hooks/…`)             | Trigger        | What it does                                                                                                                                                                                                                                                                                                  |
  | ---------------------------------- | -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
  | `tests-on-save`                    | PostFileSave   | A `.ts`/`.tsx` file in `apps/*` or `packages/*` saved → that package's unit tests (`infra/hooks/run-related-tests.mjs`).                                                                                                                                                                                      |
  | `isolation-tests-on-migration`     | PostFileSave   | A file in `packages/database/drizzle/` saved → database RLS integration tests + the web tenant-isolation suite (`run-isolation-tests.mjs`).                                                                                                                                                                   |
  | `isolation-tests-on-new-migration` | PostFileCreate | Same, for a newly created migration (drizzle-kit creates files rather than saving them).                                                                                                                                                                                                                      |
  | `ui-screenshot-check`              | PostFileSave   | A product screen saved → agent prompt: capture 1440 px and phone screenshots with the existing `tests/e2e/capture-app.mjs`/`capture-phone.mjs`, check them against `ui.md`, report regressions; if the app isn't running, say the check is still to do.                                                       |
  | `evals-on-prompt-change`           | PostFileSave   | A file under `packages/ai/prompts/` saved → `pnpm eval --fixtures` (`run-evals.mjs`). Until the eval harness exists (spec 02 task 11) it says so and skips.                                                                                                                                                   |
  | `pre-commit-secret-scan`           | PreToolUse     | Before a shell command containing `git commit`: scans every file the commit could include (staged, modified, untracked) for token formats, real local secrets (from `.env` and the environment) and forbidden files (`.env`, keys); runs the licence check if dependencies changed. Exit 2 blocks the commit. |
  | `dev-log-on-task-complete`         | PostTaskExec   | Agent prompt: append a dated, factual dev-log entry with features used, results, problems and exact verification commands.                                                                                                                                                                                    |

- **Design choices:** the hook commands are `node` scripts, so they don't depend on which shell Kiro uses on Windows. The kiro.dev docs don't name the stdin field for the saved file path, so `infra/hooks/lib.mjs` searches the payload (`file_path`, `filePath`, `path`, …) instead of assuming one. Kiro has no git-commit trigger, so the pre-commit check is a PreToolUse hook on the shell tool; it covers Kiro's commits, not a person committing by hand.
- **Verification:** `pnpm test:hooks` → 5/5 (`infra/hooks/secret-scan.test.mjs`: token formats, placeholders ignored, exact local secret found, `.env` parsing, forbidden file names; findings never contain the secret). Dry runs with sample payloads: a non-package file → no-op; `packages/shared/src/errors.ts` → `@ii/shared` tests ran, 11 passed; a prompt path → eval skip notice; a fake OpenAI key planted in an untracked file + `git add -A && git commit` → **blocked, exit 2**, message `infra/leak-probe.txt:1: openai-key` (no value shown); clean tree → passed. Hooks become active from the next Kiro session.
- **What went wrong:** `node --test infra/hooks/` treated the folder as one test file and failed; the script now names the test file. Spawning `pnpm` with `shell: true` and an argument array triggered Node's DEP0190 warning; the helper now joins fixed arguments for the shell on Windows only.

### 2026-11-12 · MCP servers and an SDK steering file (toolbox items 2 and 4)

- **Asked:** configure MCP servers (Playwright, Postgres on 5433 only, GitHub, a docs server for OpenAI/LangGraph/Next.js/Electron), then write a steering file with the exact OpenAI and LangGraph SDK calls.
- **Kiro features:** MCP; steering (`fileMatch` inclusion); the existing GitHub MCP server.
- **Server choice (checked on npm/PyPI, 12 Nov 2026):**
  - Playwright: `@playwright/mcp@0.0.85` (Microsoft, Apache-2.0), using the installed Edge, isolated profile.
  - Postgres: the official `@modelcontextprotocol/server-postgres` is **archived and unmaintained** (npm deprecation notice), and `@henkey/postgres-mcp-server` is **AGPL** (forbidden by ADR-014). Chose Postgres MCP Pro, `postgres-mcp==0.3.0` (MIT) via `uvx`, in `--access-mode=restricted` (read-only transactions, time limit), hard-wired to `localhost:5433`. Its latest release is May 2025, so it's pinned and noted as ageing.
  - Docs: Context7 hosted server (`https://mcp.context7.com/mcp`, MIT, no key), which indexes OpenAI, LangGraph.js, Next.js and Electron docs.
  - GitHub: the read-only server from earlier, unchanged.
- **What went wrong:** Kiro's permission rules block the agent from writing `.kiro/settings/mcp.json`. Kiro wrote `infra/dev/setup-mcp.mjs` for the owner to run instead: it merges the three servers into the file and keeps `github`. A dry run on a temp copy produced all four servers and no token.
- **Steering:** `.kiro/steering/ai-sdk.md`, loaded for `packages/ai/**`, `apps/realtime/**`, `apps/worker/**` and `evals/**`. Kiro installed the pinned SDKs in a throwaway folder and checked every call against their `.d.ts` files before writing it: `responses.parse` + `zodTextFormat` (accepts zod v3/v4), `output_parsed`, usage fields incl. `input_tokens_details.cached_tokens`, `function_call`/`function_call_output` items, `responses.stream` events, `embeddings.create({ dimensions })`, the error classes for retry classification, `realtime.clientSecrets.create`; LangGraph `StateGraph`/`Annotation`/`Send`/`interrupt`/`Command`, `compile({ checkpointer })`, and the five abstract methods of `BaseCheckpointSaver` that our RLS checkpointer must implement plus `serde.dumpsTyped/loadsTyped`. The throwaway folder was deleted.

### 2026-11-12 · Spec 04: Roles & Candidates (Phase 1) written

- **Asked:** create the Phase 1 spec (spec.md §12, M2/M3), then connect the existing Roles and Candidates screens to it.
- **Kiro features:** spec-driven development (`.kiro/specs/04-roles-and-candidates/` with EARS requirements, design and tasks, each task citing requirement numbers); a `context-gatherer` sub-agent mapped the existing screens, their sample-data types and the backend patterns before anything was written; steering (`ui.md`: connect, don't redesign) shaped the screen mapping.
- **What came out:** 14 requirements (permissions, roles, requirements, versioned rubrics with DB-enforced locking, AI rubric drafting, candidates without demographic fields, CV upload with magic-byte checks, extraction + AI parsing with source spans and grounding, applications, configurable pipeline, timeline, screens on real data, synthetic seed, isolation incl. a fast-check property test). Design: 11 tenant tables with composite FKs, an API table, a raw-body option for `withApi` (no browser→storage CORS), storage `putObject/getObject/delete*`, worker jobs `cv.extract`/`cv.parse`, and a per-screen mapping from the sample-data types to real view types. 14 task groups; AI parts (tasks 11–12) depend on spec 02.
- **Conflicts found and recorded as decisions (task 0, waiting for the owner):** D1, the built UI's six stages vs spec.md FR-305's example list (Kivra keeps the UI's six as the configurable default and adds Not selected/Withdrawn as closed outcomes); D2, no interviewer access to roles/candidates in Phase 1; D3, hiring managers limited to assigned roles. Also found: the sample `scoreOf()` never checks that ratings are confirmed; real Phase 1 candidates will show "Not scored" until spec 03.

### 2026-11-12 · Spec 04 tasks 0–6: data model, platform additions, roles and candidates API

- **Asked:** "commit what's done so far pls, and continue." The owner answered the D1–D3 question with "continue", so the proposed decisions were implemented (task 0 records this).
- **Kiro features:** spec-driven execution (tasks 0–6 ticked one by one with commands and results in `tasks.md`); steering (`architecture.md` request pipeline, `coding-standards.md` test rules, `safety-and-privacy.md` human-only stage changes); the `ai-sdk.md`-style habit of checking installed `.d.ts`/source before using an API, applied to pg-boss (`fromDrizzle`, queue cache) instead of guessing.
- **What came out (commits `c0d7649` … `3c0e430`, local):**
  - Tasks 1–3: five permissions, new error codes, Zod contracts; 12 tables, migrations `0005`/`0006` (RLS on all 12, append-only grants, rubric lock trigger with SQLSTATE `KV001`), repositories taking a `Scope` only. 41 database integration tests incl. a fast-check property (random workspaces only ever list their own rows).
  - Task 4: storage `putObject/getObject/deleteObject/deletePrefix` (9 SeaweedFS tests); `withApi({ rawBody })` for uploads; a producer-only pg-boss in the web app whose `enqueue(scope, …)` sends through the workspace transaction (test: rollback → no job; a payload for another workspace or with extra fields is refused).
  - Task 5: services and 10 handlers for pipeline stages, roles, requirements and rubric versions (latest unlocked draft only; copy-on-new-version; `KV001` → `RUBRIC_LOCKED`).
  - Task 6: services and 9 handlers for candidates, applications, stage moves, notes and the timeline.
  - Tenant-isolation suite grew from 9 to 28 handlers; it also proves its endpoint table matches every route file on disk.
- **Human-only stage changes, enforced by a test:** the stage-move service is imported only by `applications/[applicationId]/stage/route.ts`; a test walks `apps/`, `packages/` and `evals/` and fails if anything else imports it or calls the `moveApplicationStage` repository function (Req 10.3, spec.md non-negotiable).
- **What went wrong and how it was fixed:**
  - Role cards leaked the repository's internal `roleId` into the `counts` object of the API response; the roles test's exact-match assertion caught it. The view now copies the three counts explicitly.
  - Timeline order: a candidate added together with an application gets two rows with the same timestamp (PostgreSQL `now()` is per transaction), so "application created" could sort after "candidate added". Ties are now broken by event kind.
  - `Promise.all` over one transaction's queries would queue them on a single connection (and newer `pg` warns about it); the role-card queries run sequentially instead.
  - A PowerShell 5 script edit used `Set-Content -NoNewline` (PowerShell 7 only), silently left one change unapplied, and 12 isolation tests failed until it was applied by hand.
- **Verification:** `pnpm --filter @ii/web test:integration` → 173 passed; `pnpm --filter @ii/database test:integration` → 41 passed; `pnpm --filter @ii/storage test:integration` → 9 passed; `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm format:check` → all exit 0.
- **Known gap:** running one integration file directly with `vitest run <file>` sometimes prints "something prevents 2 Vite servers from exiting" (the app's global database pool isn't closed at teardown). Tests pass and the full `test:integration` script exits normally.

### 2026-11-12 · Spec 04 task 7: CV upload and text extraction

- **Asked:** continue spec 04 (same request as above).
- **Kiro features:** spec-driven execution (task 7 ticked with results, design.md updated where the build differed); the licence gate (ADR-014) used _before_ adding a dependency, not after; checking installed type definitions (`unpdf`, `fflate`, pg-boss `createQueue`) before writing calls.
- **What came out (commit `c3b083c`, local):** upload route with a raw body (PDF/DOCX ≤ 10 MB, magic bytes, SHA-256, private storage, document row + audit + `cv.extract` job in one transaction, the file deleted again if recording fails); a 5-minute signed link to view the original, audited; the worker's `cv.extract` job (idempotent, normalised text, safe error codes, storage reads retried and marked `storage_unavailable` on the last attempt, `cv.parse` enqueued in the same transaction); CV fixtures generated in code (a hand-built PDF, a stored-ZIP DOCX, a PDF with no text), so no binary files are committed.
- **Decisions made while building:**
  - **`mammoth` dropped.** The design named it for DOCX. Its dependency tree includes `jszip` (MIT OR GPL-3.0) and `pako` (MIT AND Zlib, and Zlib isn't on the allow-list). Kivra uses `fflate` (MIT, no dependencies) to unzip and a 20-line paragraph reader for `word/document.xml`, with a size check on the declared uncompressed size against zip bombs.
  - **Queue options shared.** pg-boss's `create_queue` SQL is `INSERT … ON CONFLICT DO NOTHING`, so whichever process creates a queue first fixes its retry settings. Web and worker both create the queues, so the settings now live once in the job contract (`JOB_QUEUE_OPTIONS`).
- **What went wrong:** a lint rule (`no-useless-assignment`) flagged a `let x = null` before a `try`. Two test runs were started in parallel with file edits and their results were discarded and re-run.
- **Verification:** `pnpm test:integration` → worker 10, database 41, web 189, storage 9, realtime 7 (all passed, against embedded PostgreSQL and a SeaweedFS 4.53 server started by the test harness); worker unit 7; `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm format:check`, `pnpm licenses:check` (128 packages) → exit 0.
- **Known gap:** if the database commit itself fails after the handler returned, the stored file is left behind (the rows roll back). Failures inside the handler delete it (tested).

### 2026-11-12 · Closing the two known gaps from spec 04

- **Asked:** "are the gaps fixed?" They weren't; both were then fixed.
- **Kiro features:** the diagnosis came from Kiro running Vitest with the `hanging-process` reporter through the terminal (the open file handles pointed at embedded-postgres's child pipes, not a guess); regression coverage for both fixes; the full Turborepo integration run repeated three times with no warnings.
- **Gap 1, orphaned CV file when the COMMIT fails.** `withApi` gained `onRollback(fn)`, which runs when the workspace transaction doesn't commit, whether the handler threw or the COMMIT itself failed (`withWorkspace` rejects in both cases). The upload service registers the file deletion there _before_ storing the file and no longer has its own try/catch. Tests in `api.int.test.ts` cover commit / handler error / failed COMMIT. The failed COMMIT is real: a temporary table with a `DEFERRABLE INITIALLY DEFERRED` unique constraint makes the handler finish normally and the COMMIT fail.
- **Gap 2, test processes not exiting ("close timed out", "something prevents 2 Vite servers from exiting").** The first diagnosis (the web app's global database pool) was only part of it: closing the pool, job producer and storage client after each file fixed single-file runs, but full runs still warned. Running Turborepo with Vitest's `hanging-process` reporter (through `node_modules/.bin/turbo -- --reporter=…`, since `pnpm exec` drops the `--`) showed the real cause: 95 file handles and 2 pipes from **embedded-postgres's child process**, whose stdout/stderr pipes stay open after its Windows `taskkill` stop. The test harness now destroys those pipes and unrefs the process after `stop()`. The SeaweedFS harness also waits for its process to exit (force-kill after 5 s) instead of sleeping 500 ms. A `teardownTimeout` increase tried along the way didn't help and was reverted.
- **Verification:** 3 full Turborepo integration runs with the hanging-process reporter → no warnings, no open handles (before: 2–3 packages warned per run); then `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm format:check`, `pnpm test:integration` → all exit 0 (web 192, database 41, worker 10, storage 9, realtime 7).

### 2026-11-13 · Pre-push review: a CI gap, five bugs fixed, one correction to this log

- **Asked:** "is everything implemented right, so that we can push?"
- **Kiro features:** the `semantic_reviewer` sub-agent reviewed the 10 unpushed commits (`origin/main..HEAD`) independently; the GitHub MCP server's job logs backed its main finding; Docker (pg17 + SeaweedFS) reproduced CI conditions locally.
- **Correction to the 2026-11-12 entry "CI run 2 … integration on pg17 + SeaweedFS":** that was wrong. Turborepo 2.11 passes only declared environment variables to tasks, and `turbo.json` declared none, so in CI `TEST_SUPERUSER_DATABASE_URL`, `TEST_STORAGE_*` and `REQUIRE_STORAGE` never reached Vitest. CI ran the database tests on embedded PostgreSQL (18 beta) instead of the pg17 service, and **skipped** the storage integration tests (the CI log says so). Reproduced locally: with a dead `TEST_STORAGE_ENDPOINT` and `REQUIRE_STORAGE=1` the suite still passed. Fix: `passThroughEnv` on `test:integration`; the same probe now fails, as it should.
- **Found once CI conditions ran for real:** a **deadlock** (40P01) in `app.upsert_user` under concurrent first sign-ins on PostgreSQL 17: two sessions each held a speculative-insert lock on one of the two unique indexes. Migration `0007` serialises writers for the same email with a transaction-scoped advisory lock; reads are unchanged. Also the Windows embedded-postgres stop: its own data-folder delete threw `EBUSY`, so the harness now deletes the folder itself with retries.
- **Bugs from the review, fixed:**
  - A CV could stay "extracting" forever: only storage errors were caught on the last attempt, and the last attempt was computed from a constant, not the queue's real retry limit. Now the handler uses the job's own `retryLimit` (`includeMetadata`), any error on the final attempt marks the document failed, and crashed/expired attempts go to a `cv.extract.failed` dead letter queue whose handler marks it failed. The worker applies queue settings with `updateQueue` at startup, so queues created by an older version get them too.
  - Deleting a candidate could leave files: deletion ran after commit with errors only logged, from a list of keys read before the delete. Now a `candidate.files.delete` job is enqueued in the delete transaction and the worker deletes the whole candidate folder, retrying until storage answers.
  - The "stage changes are human-only" test missed relative imports and direct writes. It now also catches `./stage-moves` imports, `update(applications)`, raw `UPDATE applications` and `stage_id =` anywhere outside the repository layer.
  - Raw uploads without a `content-length` were read fully before the size check; the body is now read with a running cap.
  - Duplicate requirement IDs in one save are refused; two simultaneous first rubric versions give 409 instead of 500.
- **Not fixed yet (logged as follow-ups):** PDF parsing runs on the worker's main thread without a time limit (a crafted PDF could stall it; needs a worker thread); a stage being archived while someone moves an application into it; profile version numbering under concurrent writes (no concurrent writer exists until task 12).
- **Verification:** `pnpm test:integration` 4 full runs, 2 in CI mode (pg17 + SeaweedFS containers, `REQUIRE_STORAGE=1`) and 2 local: web 192, database 41, worker 15, storage 9, realtime 7, no warnings; the upsert race test 10/10 on pg17; `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm format:check`, `pnpm licenses:check` → exit 0.

### 2026-11-13 · First push with real CI integration: one flaky test

- **Asked:** "push".
- **Kiro features:** the **GitHub MCP server** read the failing CI job logs without the `gh` CLI; the fix was written and the second run monitored through the same server.
- **What happened:** CI run 4 (`30fce18`) was the first to run the integration suites against PostgreSQL 17 and SeaweedFS (all storage tests ran, none skipped). Checks and Playwright passed; integration failed 1 of 192 web tests: the "audit events contain no PII" assertion used `/Ada|example/i`, and "ada" can appear in the hex of a random UUID in the metadata. It had passed locally by chance. Read through the GitHub MCP server's job logs.
- **Fix:** the assertion compares against the real name, email and link. A note-content check was also tightened to the exact note text.
- **Verification:** `candidates.int.test.ts` 5/5 runs; lint, typecheck, format clean.

### 2026-11-14 · Spec 04 tasks 8–10: Roles and Candidates screens on real data, demo seed

- **Asked:** "proceed" (tasks 8–9, wiring the screens).
- **Kiro features:** a `context-gatherer` sub-agent mapped both screens, every importer of the demo data and the existing UI building blocks before any edit; steering `ui.md` (connect the existing screens, don't redesign; 1440 px and 390 px; portal overlays; 16 px inputs on phones); the **UI screenshot hook** fired on every screen save, and its check was run once the app was up (`capture-app.mjs`, `capture-phone.mjs`, screenshots reviewed); spec-driven execution (tasks 8, 9, 10 ticked with results).
- **What came out:** the Roles grid, a new role page (overview, requirements editor, rubric editor with draft → publish → new version), the Candidates list (URL-driven tabs, search, role filter, pagination), the drawer (real profile, timeline, "Move stage" with a note), the candidate profile (facts with their source, CV upload with live extraction status and signed "View original", applications, notes, honest "Not analysed yet" / "Not scored" states), workspace-driven `StageStepper`/`StageChip`, and the synthetic Northwind seed (7 roles, 13 candidates with stage history). Task 10 was done here too because the screens can't be checked against an empty workspace.
- **Decisions:** "Draft with AI" isn't shown until the AI engine exists (task 11), rather than as a button that does nothing. Seeded history uses a repository function that creates an application _with_ a past instead of replaying moves, so nothing outside the stage-move HTTP route ever moves an application.
- **What went wrong:** screenshot runs timed out twice on `next dev`'s first compile of a page on this machine (one page took 92 s); re-run after the compile. A Playwright locator matched two elements (the file name appears in both the CV list and the timeline). The synthetic seed first contained a real company name; replaced with a fictional one before committing.
- **Verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test` (web 58, incl. the new experience-years tests), `pnpm format:check` → exit 0; `pnpm test:integration` → web 192, database 41, worker 15, storage 9, realtime 7; `pnpm test:e2e` → 2 passed; click-through of every new action against the running app and worker → all steps passed. The one console error during it was the intentional 400 from the title-too-short check.

### 2026-11-14 · Spec 02 tasks 1–2: AI package, model config, providers

- **Asked:** "continue phase by phase … Execute spec 02-ai-engine … Kiro Crew: once specs 02 and the desktop-app spec exist, run independent ones in parallel".
- **Kiro features:** spec-driven execution (tasks 1–2 ticked with results); steering `ai-sdk.md` (the exact OpenAI calls; every SDK shape was checked in the installed `.d.ts` before use); web search for the official OpenAI price page; the `introspect` sub-agent read the kiro.dev docs on Kiro Crew.
- **What came out:** `packages/ai` with the tier → model config (`LLM_MODEL_<TIER>`, optional fallback, startup failure for an unpriced model), the price table, an ESLint rule that blocks importing `openai` outside `src/providers`, the provider-neutral `LlmProvider` interface, `FakeLlmProvider` (scripted JSON/text/tool calls/errors/truncation/latency, deterministic embeddings; exported from `@ii/ai/testing`) and `OpenAiProvider` (Responses API, `store: false`, no SDK retries, provider error messages dropped).
- **What went wrong:** the first `stream()` passed the non-streaming body type to `responses.stream`, which typecheck rejected (`ResponseStreamParams`). Switched to `responses.create({ ...body, stream: true })`, which returns the SDK's typed event union. Task 1.1's `prompts/` folder had been skipped; added.
- **Kiro Crew:** not startable from this session. Crew is a separate desktop app with its own Gateway (`localhost:5476`) and `kirocrew` CLI; neither is installed on this machine. The owner needs to install and sign in before parallel runs can be logged.
- **Verification:** `pnpm --filter @ii/ai test` → 30 passed (config 4, fake provider 8, OpenAI contract 18 against a mocked `fetch`); `pnpm --filter @ii/ai typecheck` and `lint` → clean; `prettier --check packages/ai` → clean.

### 2026-11-14 · Spec 02 task 3: AI tables, pgvector without breaking the no-Docker tests

- **Asked:** continue spec 02.
- **Kiro features:** spec-driven execution (task 3 ticked with results); an ADR written for the one real decision (ADR-022); the CI-mode integration run reproduced GitHub's pg17 + SeaweedFS setup on the local Docker containers.
- **What came out:** eight tenant tables (workflow runs, the append-only usage ledger, AI limits, LangGraph checkpoints and writes, knowledge documents, chunks with a generated `tsvector`, the embedding cache) with RLS, minimum grants and composite FKs; repositories for runs/limits/ledger, checkpoints and the knowledge base (including cosine and full-text search); 21 integration tests. One of them checks every table that has a `workspace_id` column for RLS and a policy, so a future table without them fails CI.
- **Problem and decision:** pgvector is in the dev/CI/production image but not in the embedded PostgreSQL binaries the no-Docker tests use, and it isn't a trusted extension, so the migration role can't create it. The superuser bootstrap now creates it where available; migration `0009` adds the embedding columns only if it exists; vector tests skip locally and `REQUIRE_VECTOR=1` in CI makes them fail instead (same pattern as `REQUIRE_STORAGE`). The gate was checked both ways.
- **What went wrong:** Drizzle names every declared column in its `INSERT … RETURNING`, so declaring `embedding` in the schema would have broken inserts where the column is absent. The column is now left out of the Drizzle schema and its snapshots, and handled with SQL in `kb.ts`. A follow-up `drizzle-kit generate` confirmed there is no drift. An attempt to delete and regenerate the migration files was blocked by Kiro's safety check; the snapshots were edited in place instead. Turbo stopped the integration run because `@ii/ai` has no integration tests yet; its script now uses `--passWithNoTests`.
- **Design change:** `embedding_cache` is per workspace with RLS (the design had a shared cache). Embeddings come from tenant text, so they should follow the workspace's isolation and deletion; deleting a document also purges cache entries no chunk uses.
- **Verification:** `pnpm test:integration` (CI mode, `REQUIRE_VECTOR=1`) → web 192, database 61 + 1 skipped, worker 15, storage 9, realtime 7; embedded → database 60 + 2 skipped; `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm format:check` → exit 0; `pnpm db:bootstrap` on the dev database → vector 0.8.7, 10 migrations applied.

### 2026-11-14 · Spec 02 task 4: the AI gateway, and a property test with teeth

- **Asked:** continue spec 02.
- **Kiro features:** spec-driven execution (task 4 ticked with results); steering `ai-sdk.md` and `architecture.md` (every model call through the gateway, tiers rather than model names, retries only for errors that can recover, no content in logs); **property-based testing** with fast-check for the budget guard, as `hackathon.md` lists it.
- **What came out:** `AiGateway` (`structured`, `step` for tool calls, `stream`, `embed`) with the router, cost in integer micro-dollars, a conservative token estimate, `BudgetHandle` (reserve the worst case before the call, settle to the actual; agent budgets draw on the run's), full-jitter backoff, a single fallback attempt, one constrained repair for invalid JSON, a ledger row for every attempt and OpenTelemetry spans with an allow-list of attributes.
- **Property:** across a parent budget and two children, any random sequence of up to 80 reserve/settle/release steps never takes spend plus reservations past any limit (500 runs). To check the test can fail, the parent check was disabled on purpose: fast-check failed after 6 runs and shrank the case to a single 1 µ$ reservation under a zero parent limit. Then reverted.
- **What went wrong:** the first attempt at that mutation check batched the edit, the test run and the revert together, so the test may have run on reverted code ("11 passed"). Redone one step at a time, the check failed as expected. A lint rule (`no-this-alias`) flagged the budget chain walk; replaced with a small recursive helper. A ledger write failing after a successful call would have surfaced as "provider unavailable"; only provider errors are mapped now, and other errors pass through unchanged.
- **Design change:** `CallContext` carries the workspace context rather than a database `Scope`, so the ledger writes in its own short transaction and no transaction stays open for the seconds a model call takes.
- **Verification:** `pnpm --filter @ii/ai test` → 64 passed; `pnpm --filter @ii/ai test:integration` on pg17 → 1 passed (ledger rows per attempt, cost matches the in-memory budget to the micro-dollar, invisible to another workspace); typecheck and lint clean.

### 2026-11-14 · Spec 02 task 5: prompt, tool and agent registries

- **Asked:** continue spec 02.
- **Kiro features:** spec-driven execution (task 5 ticked); steering `architecture.md` ("agents are registry config", "tools enforce tenant scope themselves", stable prompt prefix first for caching) and `safety-and-privacy.md` (CV and transcript text are data, never instructions).
- **What came out:** prompts as versioned files with strict rendering and a hash of what was sent; the `<data>` wrapping for untrusted content (it strips nested and split tags such as `<da<data>ta>`, so a CV can't close its own block); a tool registry where the runtime supplies the workspace scope and role, and every failure goes back to the agent as a structured result; an agent registry that checks all definitions at startup and lists every problem at once.
- **Decisions:** a prompt file can't use variables above its `<!-- input -->` line, which keeps the cacheable prefix identical on every call (Req 5.4) and turns that rule into a load-time error. Tool errors returned to the model never include the tool's own error text, which could contain candidate data.
- **What went wrong:** typed lists of tools/agents with different input types didn't type-check (`never` as the input type rejects every concrete tool). Replaced with a documented `any` alias, as the coding standards ask. An unrequested check I'd added (output budget vs. 4× input) was removed. Two edits ran in the same batch as the test command; checks were re-run afterwards.
- **Verification:** `pnpm --filter @ii/ai test` → 81 passed; typecheck and lint clean.

### 2026-11-14 · Spec 02 task 6: the agent executor

- **Asked:** continue spec 02.
- **Kiro features:** spec-driven execution (task 6 ticked); the task's own "Verify" line listed the five cases to test, and each one has a test.
- **What came out:** `AgentExecutor`: permission and input checks before any model call, prompt rendering, a child budget of the workflow's, the tool loop (parallel tool runs, results returned as `<data source="tool">` blocks, a new message list each turn) and the iteration cap. The run result records every requested tool call with its status, including the ones refused.
- **Decision:** what the agent budget numbers mean, since the design left it open. `maxOutputTokens` is the per-call cap that Req 2.1 asks for, `maxInputTokens` caps the estimated input of any one call, and `maxCostUsd` caps the whole agent run across turns. A cumulative output-token budget would have used up the whole allowance on the first turn's reservation.
- **Verification:** `pnpm --filter @ii/ai test` → 90 passed (9 new); typecheck and lint clean after one `import type` fix.

### 2026-11-14 · Spec 02 task 7: safety layer (blocklist, fail-closed classifier, grounding)

- **Asked:** continue spec 02.
- **Kiro features:** spec-driven execution (task 7 ticked); steering `safety-and-privacy.md` (the prohibited list, "fail closed", content-only communication assessment) turned directly into blocklist categories and report rules; **property-based testing** for the safety filter, as `hackathon.md` lists it.
- **What came out:** a deterministic blocklist (12 categories, plus report-only rules for describing the person: age words, accent, appearance, emotion, "culture fit", hesitation); a `small`-tier classifier behind it with a versioned prompt; a fail-closed wrapper (error, timeout, budget refusal or a malformed verdict list blocks the whole batch); grounding checks for cited IDs and quotes; a `safety.check` span with the counts.
- **What was hard:** false positives. The first draft would have blocked "race condition", "React Native", "health checks", "tree nodes that have children" and "the first language you learned to program in". The patterns now target the candidate ("are you…", "your…"), with exclusions for the technical phrases. Each of those phrases is in the allowed list, so a future edit that breaks one fails the suite.
- **Properties:** a blocked question stays blocked with any surrounding job-related text, casing or spacing (1,000 runs), and allowed questions stay allowed with neutral surrounding text (300 runs).
- **Verification:** `pnpm --filter @ii/ai test` → 161 passed (71 new); `pnpm --filter @ii/ai test:integration` on pg17 → 3 passed; typecheck and lint clean.

### 2026-11-14 · Spec 02 task 8: workflow runtime, and a correction to the 13 Nov entry

- **Asked:** continue spec 02.
- **Kiro features:** spec-driven execution (task 8 ticked; the task's "Verify" line became the 9 integration tests one for one); steering `ai-sdk.md` (the checkpoint-saver methods and "never the library's default Postgres saver"). The installed `@langchain/langgraph-checkpoint` 1.2.2 `.d.ts` was read before writing the saver; it has a newer contract than the steering file listed (write ordering by `writesSortKey`, `WRITES_IDX_MAP`), and the saver follows it.
- **What came out:** `RlsCheckpointSaver` (every call through `withWorkspace()`, bound to one run), `WorkflowRunner` (start with a locked reservation and same-transaction enqueue, execute, resume, cancel), `ConcurrencyLimiter`, `withDegraded`, and the exit-gate sample graph: `Send` fan-out to two agents, grounding, `interrupt`, finish. Migration `0010` adds `workflow_runs.resume_value`, so a person's answer to an interrupt waits under RLS instead of in the job queue.
- **Checked:** a run that fails in one fan-out branch resumes without re-running the branch that finished. Its result comes back from the checkpoint's pending writes (strengths agent: 1 call before and after the resume). Cancellation cut off the in-flight call, and the second agent never called the provider.
- **Correction to the 13 Nov entry:** it says "Migration `0007` serialises writers for the same email with a transaction-scoped advisory lock". That's wrong: `0007` was committed with only the generated placeholder comment, so the fix never shipped. It surfaced today when the 20-way first-sign-in race test failed once during a full run and passed when re-run alone. Migration `0011` adds the advisory lock that `0007` was meant to add; the race test then passed 10 of 10 runs on pg17, and the dev database's `upsert_user` now contains the lock.
- **What went wrong otherwise:** my first cancellation assertion counted answers rather than provider calls (the fake answers after its latency, so a call that was cut off counts as a call with no answer). Fixed the assertion; the behaviour was right.
- **Verification:** `pnpm test:integration` (CI mode, `REQUIRE_VECTOR=1`) → web 192, database 61 + 1 skipped, worker 15, storage 9, realtime 7, ai 12; `pnpm lint`, `pnpm typecheck`, `pnpm test` (ai 161) → exit 0; `pnpm db:migrate` on the dev database → 12 migrations.

### 2026-11-14 · Spec 02 task 9: RAG (chunker, ingestion, hybrid retrieval)

- **Asked:** continue spec 02.
- **Kiro features:** spec-driven execution (task 9 ticked); **property-based testing** for the chunker, as `hackathon.md` lists it ("chunks re-join to the source and stay within size limits").
- **What came out:** a chunker whose chunks are exact slices of the source with heading and page locations; ingestion that embeds only cache misses and makes the model call outside any database transaction; hybrid retrieval (pgvector cosine + PostgreSQL full-text, reciprocal-rank fusion, filters in both queries, RLS through `withWorkspace()`).
- **Property:** for random text built from words, spaces, blank lines, headings, form feeds and arbitrary Unicode, with random window and overlap sizes (500 runs), every chunk is an exact, ordered, non-empty slice within the size limit, and every non-space character is in some chunk.
- **What went wrong:** two of my own test expectations were wrong; the code was fine. The fixed chunking example used a window large enough that the second chunk began in the first section, so its "Scoring" heading assertion couldn't hold. A smaller window tests what was meant. The cache test also expected one embedding call too many.
- **Verification:** `pnpm --filter @ii/ai test` → 168 passed; integration on pg17 → 15 passed; on embedded PostgreSQL → 12 passed, 3 vector tests skipped (ADR-022); typecheck and lint clean.

### 2026-11-14 · Spec 02 task 10: tracing and the AI Ops aggregates

- **Asked:** continue spec 02.
- **Kiro features:** spec-driven execution (task 10 ticked); web search for Langfuse's OTLP endpoint (cited in ADR-023); the installed OpenTelemetry `.d.ts` files read before writing code; the licence gate after each dependency.
- **What came out:** `startTracing` (OTLP/HTTP to self-hosted Langfuse or any collector, enabled only by env), a test that runs an agent through an in-memory exporter, and `aggregateUsage` / `workflowRunSummary` for the AI Ops data API.
- **Decision (ADR-023):** traces carry metadata only, Langfuse included. Content in traces would be another copy of CV and transcript text outside the deletion cascade. The span attribute allow-list is a TypeScript type, so adding a content attribute fails to compile.
- **What went wrong:** OpenTelemetry JS reorganised its packages. The latest `sdk-trace-base` peers on an older `@opentelemetry/api` than ours, and the exporter now uses `@opentelemetry/sdk-trace` 3.x, whose span processors take `{ exporter }` rather than an exporter. Typecheck caught that. A "no upper bound" date sentinel (`8.64e15` ms) was outside PostgreSQL's timestamp range; the bound is now optional in the SQL. My span test expected attempt numbers to continue across model turns; they restart per turn, which is what the ledger records too.
- **Verification:** `pnpm --filter @ii/ai test` → 170 passed; `src/ai.int.test.ts` on pg17 → 21 passed + 1 skipped; licence check → 158 production packages pass.

### 2026-11-14 · Spec 02 task 11: evaluation harness, and the prompt-change hook goes live

- **Asked:** continue spec 02.
- **Kiro features:** spec-driven execution (task 11 ticked); the **agent hook** "Run AI evals on prompt change" (`.kiro/hooks/evals-on-prompt-change.json`), set up earlier with a placeholder, now runs real evals. Run by hand with a prompt-file payload, it printed "prompt packages/ai/prompts/safety.classify/v1.md changed → pnpm eval --fixtures … evals passed".
- **What came out:** `@ii/evals` (suites, JSONL datasets, a runner that records agent/prompt/model versions, baseline comparison, a markdown report), the first suite (`safety.classifier`, 26 synthetic cases), a committed baseline and a CI step. Live mode exists behind `--live --budget` and has never been run (paid).
- **Decisions:** a baseline for another prompt _version_ isn't compared, since a new version starts its own baseline. Changing the text of an already-baselined prompt version fails the run, which enforces "a prompt version is never edited once used". The optional judge is deferred to the report writer (spec 03); nothing produces free text worth judging yet.
- **What went wrong:** two edits missed after Prettier had reformatted the files, which left a reference to a variable that didn't exist yet; typecheck would have caught it. Re-read the files and redid the edits. `console.log` in the CLI tripped the lint rule; it writes to stdout directly now.
- **Verification:** `pnpm eval --fixtures` → pass (accuracy 1, protected_recall 1, allow_rate 1), exit 0; `pnpm --filter @ii/evals test` → 5 passed; `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm format:check`, `pnpm licenses:check` → exit 0.

### 2026-11-14 · Spec 02 exit gate (12.1); live check waiting for approval

- **Asked:** "continue spec 02 — do the exit gate."
- **Kiro features:** spec-driven execution (task 12.1 ticked; the exit gate run list from the spec design became the check list); steering `ai-sdk.md` and `architecture.md` checked before the first paid model call.
- **What passed:** the phase 1a gate in spec.md §12: "Sample multi-agent workflow runs checkpointed, resumable, within budget, traced and tenant-isolated". It's `runner.int.test.ts`, run by CI's integration job on the fake provider. The happy-path run wrote 2 ledger rows totalling $0.00092, equal to the run's `actual_cost_usd`.
- **Full results (CI mode on the local pg17 + SeaweedFS containers):** lint and typecheck 11/11; unit tests (ai 170, evals 5, every package); format; licences (158 production packages); `pnpm eval --fixtures` pass; integration web 192, database 62 + 1 skipped, ai 15, worker 15, storage 9, realtime 7.
- **Spec 02 in numbers:** tasks 1–11 and 12.1 done in 11 commits (`471b8fc` … `aa729e5`, not pushed); four fast-check properties (budget guard, blocklist ×2, chunker); two ADRs (022 pgvector, 023 metadata-only traces); one inherited bug found and fixed (the empty migration `0007`).
- **Waiting on the owner:** 12.2 (a live OpenAI run capped at $0.10, to compare our ledger with OpenAI's usage page), the push, and Kiro Crew (not installed on this machine).

### 2026-11-14 · Spec 02 task 12.2: the live check found a real bug, and the eval caught over-blocking

- **Asked:** the owner added `OPENAI_API_KEY` and approved the paid check ("i added the OPENAI_API_KEY in .env"), the push and committing the review ("commit it as evidence").
- **Kiro features:** the **evaluation harness** (task 11) in live mode, which earned its keep on its first real run; the GitHub MCP server to watch CI after the push; steering `ai-sdk.md` updated with the reasoning-effort call so later code doesn't repeat the mistake.
- **Bug 1 (found by the live check):** every classifier verdict was `fail_closed`. A diagnostic call (finish reason and token counts only) showed `finish=length` with **no text**: gpt-5-nano is a reasoning model, and its hidden reasoning used the whole 120-token output cap. Unit tests couldn't catch it, since the fake provider doesn't reason. Fix: optional `LLM_REASONING_<TIER>` (validated, sent only to the primary model) and an output cap sized for reasoning plus the answer. Fail-closed did its job: nothing unsafe got through while the classifier was broken.
- **Bug 2 (found by the live eval):** with the classifier answering, prompt v1 blocked 3 of 7 job-related questions (screen-reader accessibility, health checks, explaining eventual consistency); allow_rate was 0.57 against a 0.9 threshold. Prompt v2 says what to allow as well as what to block. A new version rather than an edit, so the harness's "prompt versions are immutable" rule held. `minimal` effort still over-blocked one question; `low` scored 1.0 on all three metrics twice in a row.
- **Result:** a final live check of $0.000432 across 4 calls (2 agents, 1 classifier batch, 1 embedding), workflow succeeded after approval, 2 of 4 test questions blocked for the right reasons. All of today's paid runs together came to well under $0.05.
- **Why the order mattered:** fixture tests and properties passed throughout. Only a run against the real model exposed both bugs, and the eval harness turned "seems wrong" into a number with a threshold.

### 2026-11-14 · Evidence screenshots and Kiro Crew setup

- **Asked:** "Take screenshots of specs, hooks and Crew runs as you go and save them in docs/kiro/media/."
- **Kiro features:** Playwright (no network, no new dependency) rendered the evidence; the `introspect` sub-agent read the kiro.dev Crew docs (worktree layout, `kirocrew run` behaviour) before the first Crew run was attempted.
- **What came out:** `tests/e2e/capture-evidence.mjs` renders a spec, hook file, report or terminal output as a page and screenshots it with Playwright (no network, no new dependency). The first five images and an index are in `docs/kiro/media/`.
- **Kiro Crew:** the desktop app is installed (Crew 0.12.2). It bundles its own CLI, which isn't on PATH; `.tools/kirocrew.cmd` (git-ignored) calls it. `kirocrew doctor` finds the bundled `kiro-cli` but reports **"kiro auth: not signed in"**. Sign-in is a device-code flow the owner has to approve, so parallel runs wait for that. The `introspect` sub-agent confirmed from the kiro.dev docs that `kirocrew run` accepts any markdown file (a spec's `tasks.md` included), runs each in its own git worktree on a `kirocrew/task/<id>` branch, and doesn't merge.

### 2026-11-14 · Three known bugs fixed before spec 04 tasks 11–13

- **Asked:** "if there a bug, fix it before proceeding with spec 04 tasks 11–13".
- **Kiro features:** the `context-gatherer` sub-agent mapped the code tasks 11–13 touch, and confirmed the profile-version race on the way; the 13 Nov review's open follow-ups were the work list.
- **Fixed:**
  - **Profile version race.** `insertProfile` computed `max(version)+1` without a lock. A reviewer's save and the coming `cv.parse` job could collide on the unique `(candidate_id, version)`. It now locks the candidate row first. A test runs 6 concurrent writes; with the lock removed on purpose it failed with exactly that unique violation.
  - **Archiving a stage during a move into it.** Both paths now lock the stage row. The test holds a move into a stage uncommitted while the stage is being removed: with the lock the removal waits and gets `STAGE_IN_USE`; without it, both succeeded.
  - **PDF parsing could block the worker.** pdf.js now runs in a worker thread (`pdf-thread.mjs`), terminated after 20 s with the safe code `pdf_timeout`. The test checks that the parent's event loop keeps ticking and that a normal PDF still parses.
- **Verification:** `pnpm test:integration` (CI mode) → web 193, database 63 + 1 skipped, ai 15, worker 15, storage 9, realtime 7; worker unit 8; typecheck and lint clean.

### 2026-11-14 · Spec 04 tasks 11–12: AI rubric drafting, AI CV parsing and profile review

- **Asked:** continue with spec 04 tasks 11–13 on the new AI engine.
- **Kiro features:** spec-driven execution (tasks 11.1–11.2 and 12.1–12.3 ticked with status notes); the `context-gatherer` sub-agent mapped the routes, services, worker jobs and UI the tasks touch before any edit; steering `architecture.md` decided where the model calls live; the **isolation completeness test** (every route must have a cross-workspace entry) failed on the two new routes until entries were added, and the new entry then caught a real ordering bug.
- **What came out:** two workflows in `packages/ai` (`rubric.draft`, `cv.parse`) run by the worker's `ai.workflow.run` job; the web app only starts runs through `@ii/ai/start`, so no model call happens in a request handler. Shared `locateQuote`: the model quotes, code finds the span (case, whitespace, quote styles and dashes tolerated); facts and sources that can't be found are dropped. A "Draft with AI" control in the rubric editor with per-competency sources, a "Review profile" dialog that saves a new reviewed version, and the CV panel's analysis state. Hand-written, labelled eval fixtures for both agents (recording live outputs would have been another paid run).
- **Decisions:** an AI rubric is always a new draft version labelled AI, never published; competencies need at least one checked source and pass the safety filter (fail closed). CV fact text is the CV slice, not the model's wording; personal details are dropped. A file already parsed in the workspace (same checksum) is copied without a model call. Checkpoints are deleted when a run ends, and deleting a candidate deletes their parse runs.
- **What went wrong:** the isolation test expected 404 for another workspace's role but got 503, because `draftRubricWithAi` checked "AI configured?" before checking the role was visible. That order tells a caller a role ID exists before the visibility check. Moved the AI check after `requireVisibleRole`; the AI-off test for an existing role still gets 503.
- **Verification (CI mode, local pg17 + SeaweedFS):** `pnpm test:integration` → web 210, worker 17, database 63 + 1 skipped, ai 23, storage 9, realtime 7; `pnpm test` → ai 177, web 58, worker 8, evals 5 and the rest passing; `pnpm lint` and `pnpm typecheck` 11/11; `pnpm format:check` clean; `pnpm licenses:check` 158 packages; `pnpm eval --fixtures` 3 suites pass.
- **Still open:** task 13 (Playwright journey and exit gate) and the visual check of the new screens.

### 2026-11-14 · Visual check of the spec 04 AI screens, and a bug the dev server warned about

- **Kiro features:** the UI screenshot workflow from `ui.md` (`tests/e2e/capture-app.mjs` at 1440 px, `capture-phone.mjs` at 390 px, Edge through Playwright); the images were reviewed against `ui.md` before being saved to `docs/kiro/media/`.
- **What the screens show:** the rubric tab has "New version" and "Draft with AI" side by side; the candidate profile has "Review profile" on the About panel and the CV panel unchanged when there's no CV. No overflow at either width, no console errors. Only the web app ran (no worker), so nothing could start a paid AI job.
- **Bug found:** opening the rubric tab logged pg's "client.query() when the client is already executing a query" deprecation. `rubricView` and `roleSources` (both new in task 11) ran two queries at once with `Promise.all` on the one transaction client that `withWorkspace` provides. pg queues them today; pg@9 will reject it. Now the queries run one after another. The other `Promise.all` uses in the repo are serialisation or tool calls, not queries on a shared client.
- **What went wrong:** the first capture runs timed out. The dev server compiles each page on first visit and reported a slow filesystem (13.5 s benchmark), and running both scripts at once made it worse. Running them one after another worked; the shots marked "Compiling" show the Next.js dev badge, not the app.
- **Verification:** rubric, roles and isolation integration tests → 143 passed; web lint, typecheck and Prettier clean.

### 2026-11-14 · Spec 04 task 13.1: the roles and candidates journey in Playwright (desktop and phone)

- **Kiro features:** spec-driven execution (13.1 ticked; 13.2 waits for CI); the `context-gatherer` sub-agent mapped every label, button and status text along the journey from the source, so the test uses the UI's real accessible names (there are no test IDs); steering `coding-standards.md` ("tests never call paid providers") drove the new AI switch.
- **What came out:** `tests/e2e/roles-candidates.spec.ts`. On a desktop, a new owner creates a role, requirements and a published rubric, adds a candidate who applies, uploads a synthetic CV that the real worker extracts, and moves the stage; the timeline shows each step. On a 390 px touch viewport, the same owner reads the profile (tab bar, no horizontal overflow), moves the stage again in the bottom sheet and reads the rubric.
- **Problem found while setting it up:** `.env` now has an OpenAI key, so a CV upload in an E2E run would start a paid `cv.parse`. Clearing the key doesn't work through `pnpm dev`: turbo filters the environment and both apps then reload `.env`. I checked on this machine that an empty variable survives `spawn` and that `process.loadEnvFile` and `--env-file` don't override it, but went with an explicit switch instead: `AI_DISABLED=1` (validated as the literal "1", `aiConfigured()` shared by web and worker, unit-tested). `pnpm dev:e2e` now starts the web app and the worker directly with it set, and CI sets it too.
- **What went wrong:** the first run failed on a loose selector. The file name appears both in the CV panel and in the timeline ("CV uploaded · …"), so Playwright's strict mode refused it. An exact match fixed it. Everything before that step had already passed on the first try.
- **CI:** the e2e job now starts SeaweedFS, creates the bucket and starts the worker (health check on :4100), with the local-dev storage credentials from `infra/seaweedfs/s3.json`.
- **Verification:** `pnpm test:e2e` (Edge, `pnpm dev:e2e`) → 4 passed in 8.0 min; `pnpm lint` and `pnpm typecheck` 11/11; `pnpm test` 10/10 (validation 22); `pnpm test:integration` CI mode → web 210, worker 17, database 63 + 1 skipped, ai 23, storage 9, realtime 7; format, licences (158) and `pnpm eval --fixtures` (3 suites) pass.

### 2026-11-15 · Spec 04 exit gate (13.2): CI green with the new E2E job

- **Kiro features:** the **GitHub MCP server** read CI run 9's jobs; spec-driven execution (13.2 ticked from the CI result, not assumed).
- **What passed:** CI run 9 on `4486021` (all jobs, including the e2e job that now starts SeaweedFS, creates the bucket and starts the worker, then runs the roles and candidates journey on desktop and phone). Checked through the GitHub MCP server.
- **Spec 04 in numbers:** tasks 0–13 done; the exit gate "a role with requirements and a rubric, and a candidate with a parsed CV, sit in a pipeline" is covered by the E2E journey (extracted CV, AI off) and `cv-parse.int.test.ts` (AI-parsed profile with CV sources, fake provider).

### 2026-11-15 · First Kiro Crew runs: specs 05 and 06 in parallel (blocked on tool approval)

- **Asked:** "can u use kiro crew?" Then the owner signed `kiro-cli` in (GitHub) and said to continue.
- **Kiro features:** **Kiro Crew Task Runner** (two parallel runs, one brief per spec, run with `kirocrew run <brief> --no-test`); the `introspect` sub-agent checked the Crew docs on task work directories after the first empty-workspace failure; every failure mode recorded for the write-up.
- **Setup:** one brief per spec in `.kiro/crew/briefs/` (goal, sources to read, what to cover, format rules taken from spec 04, done-when), run with `kirocrew run <brief> --no-test`, one run per spec at the same time.
- **What went wrong, in order:**
  1. **Empty work folder.** The first runs worked in `~/workplace/kirocrew-workspace/taskrunner_main/<brief>`, an empty folder, with git off. The agents saw no repo and said so instead of guessing ("I can't invent FR IDs… a spec built on guesses would be wrong"). The `introspect` sub-agent checked the Crew docs: the task work directory is `{work_dir}/{spec_stem}/`, and there's no `--repo` flag.
  2. **Shared base folder.** With `taskrunner.workspace_dir = D:\kivra-crew` and one git worktree per spec named after the brief, both runs used `D:\kivra-crew` itself and still found no repo; one run's record said "Gateway crashed before task decomposition". The machine had about 0.5 GB of free memory at the time.
  3. **Worked:** setting `taskrunner.workspace_dir` to the spec's worktree just before each start. Crew then made its own worktree and branch (`kirocrew/task/06-desktop-live-copilot_1794711715`), decomposed the brief into 13 steps, and read spec.md, agents.md, the ADRs, the steering files, spec 04 and the code (steps 1–6 passed).
  4. **Blocked:** every file write and shell call waited for a tool approval that an unattended run never gets ("Unattended run prompting after a 30s wait"), so nothing was written. The spec 05 agent also flagged the "Where to work" edit to its own brief as an unrequested change and asked for it to be left out of commits: it was checking its brief against git history.
- **Stopped both runs.** Lifting the approval prompts is a Crew security setting (`dangerously_skip_permissions` / approving in the dashboard), so it waits for the owner. Crew also runs without an OS sandbox on Windows (its own warning), so its agents could read secrets in the user profile.
- **Other noise:** an unrelated `unityMCP` server from the user-level MCP config fails to start on every step; harmless here.

### 2026-11-15 · Kiro Crew writes spec 06; an independent review finds what it got wrong

- **Asked:** run the next specs with Kiro Crew, with the owner approving tool calls ("lets start with 1 i will watch the screen").
- **Kiro features:** **Kiro Crew Task Runner** (started from the dashboard's From Spec tab with a brief in `.kiro/crew/briefs/`), the Crew **notifications inbox** for tool approvals, a `general-task-execution` **sub-agent** as an independent reviewer in a clean context, the `introspect` sub-agent for Crew's docs, the **GitHub MCP server** for CI, and Playwright to record the Crew dashboard.
- **What it took to get a run going:**
  1. Runs started with `kirocrew run` from a terminal can't ask for approval: every write and shell call was refused ("the tool policy of this unattended run allows only read-only calls"). Starting the run from the dashboard fixed that; each call then appeared as an Approve/Reject card in the bell inbox, and the owner approved them (read-only `git` and `Get-Content` calls, then the three spec files).
  2. `taskrunner.workspace_dir` had to point at a git worktree of the repo; Crew then made its own worktree and branch (`kirocrew/task/plan_1794714559653828000`).
  3. Steps sat at "pending" for minutes. Crew's log said why: "host memory is critical (~1.2 GB free, critical ≤ 2 GB)". This 8 GB machine runs the Kiro IDE (~1.7 GB) and Crew (~1.3 GB). Lowering `agent.spawn_min_memory_gb` and `agent.resource_critical_gb` to 1.0 let it continue.
  4. The `unityMCP` warning on every step is an unrelated server in the user-level MCP config; harmless.
- **What came out:** 16 of 16 steps, no replans, one commit with exactly the three spec files (1,178 lines: 24 requirements with 168 EARS criteria, design, 20 tasks). Videos and stills of the DAG at the start and the end are in `docs/kiro/media/crew-spec-06-*`.
- **Review:** `docs/kiro/reviews/spec-06-crew-review.md`. Traceability, safety rules and format were right. Six blockers, all where the spec met code it hadn't checked: a CV fact-ID schema that would have dropped every CV-sourced suggestion, checkpoints keyed in a way the built `RlsCheckpointSaver` can't store, an upload path through a route capped at 1 MB, a latency budget missing the safety classifier call, and gaps in the consent flow. The Crew agent was careful about what it didn't know (it refused to write from guesses when it couldn't see the repo) but didn't verify names against the code.
- **Lesson applied:** the spec 05 brief now lists the exact names and patterns the review found (tables, fact IDs, `withApi`, error codes, `WorkflowRunner`, `aiConfigured()`, demo types), so the next run starts where this review ended. The draft was merged unchanged so the Crew output stays visible in history; fixes follow in separate commits.

### 2026-11-15 · Product decisions: practice interviews by voice, help for inexperienced interviewers, OCR fallback

- **Asked:** the owner wanted inexperienced interviewers to feel confident, a demo where judges sit in the interviewer's seat, contradiction checks within the interview, and CV reading that doesn't fail. They also asked whether agents should produce the final score and ranking.
- **Decided and recorded:**
  - **Practice interviews (M17, ADR-025):** a real feature and the judges' demo. In the browser, the interviewer talks to a fictional simulated candidate that answers by voice, through the same copilot and assessment as a real interview; practice data never mixes with hiring data; spend caps and text and scripted fallbacks.
  - **Interviewer support:** "What a good answer includes" on planned and suggested questions (FR-407, FR-522), one-line term explanations (FR-523), manual coverage ticks (FR-524), contradictions within the interview with both quotes and timestamps, neutrally worded (FR-521, FR-612), and the number and mix of planned questions (FR-406).
  - **Score (ADR-026):** discussed and kept. Agents draft every verdict, rating and the draft score; the score the hiring team sees comes from confirmed ratings, and Kivra doesn't rank. Confirmation got easier instead: quotes and the matched anchor on every rating, and "Accept all" once each rating has been opened (FR-611).
  - **OCR fallback (FR-309, ADR-024):** a quality check in code, then a vision model through the gateway for scans, photos and garbled text; spec 04 Requirement 15 and task 14.
- **Kiro features:** steering `ai-sdk.md` gained the exact image-input and text-to-speech calls, checked against the installed `openai` 7.56.0 type definitions, before any code uses them; agents.md gained four agents (answer guide, term explainer, claim tracker, simulated candidate).

### 2026-11-15 · CI caught a chunker bug with a new random seed; spec 06 revised (rev 2)

- **Kiro features:** **property-based testing** did the finding: the fast-check suite failed in CI on a new seed, and replaying fast-check's exact `seed` and `path` gave the real input; a `general-task-execution` sub-agent applied the review and revised spec 06, verifying every name against the code first.
- **CI failure, a real bug:** the RAG chunker property test (fast-check, spec 02 task 9) failed on a docs-only push with a new random seed. The printed counterexample passed when rebuilt by hand, because the printout collapsed the spaces; replaying fast-check's exact `seed` and `path` gave the real input (`"     \n\n# Heading\n\n    \n\n"`, maxChars 23). Two overlapping windows trimmed to the same "# Heading", so the chunk came back twice. Fix: after trimming, drop a window that adds nothing past the previous chunk; a window with the same start that reaches further replaces it. A regression test fails on the old code (`[[7,16],[7,16]]`) and passes now; the CI seed passes and a 30,000-run sweep found nothing else. The property earned its place: no hand-written test had this shape.
- **Spec 06 rev 2:** a `general-task-execution` sub-agent applied the review (`docs/kiro/reviews/spec-06-crew-review.md`) and the owner's additions, verifying every name against the code first. Result: 36 requirements, 246 EARS criteria, 32 tasks; every criterion cited by a task and no dangling IDs (checked again with a script). Highlights: one `copilot.live` run per session through a new `WorkflowRunner.startLive()`, presigned per-chunk uploads checked at finalize, a latency budget that includes the safety classifier, one status machine with a named writer per transition, consent pinned per session, the existing realtime protocol extended rather than replaced, and a fake-provider mode for E2E with a separate owner-approved paid latency run. New: claim tracker (FR-521), answer key points (FR-522), term explanations (FR-523), manual coverage (FR-524), and practice interviews by voice (M17) ordered **before** the desktop app so the judges' no-install path works early.
- **Open:** names that belong to spec 05 (`interviews`, plans) are pinned once spec 05 lands (task 19.3); the Better Auth `bearer` plugin is checked before use (task 17.1).

### 2026-11-15 · Kiro Crew writes spec 05 with the review's lessons; review and rev 2 align specs 05 and 06

- **Kiro features:** Kiro Crew Task Runner (dashboard start, owner approvals in the inbox), two `general-task-execution` sub-agents (an independent reviewer, then a reviser), Playwright recording of the Crew dashboard.
- **What changed from the spec 06 run:** the brief carried the spec 06 review's lessons, and Crew planned its own "Verify names against code" step (8 steps instead of 16, about half the time). The review (`docs/kiro/reviews/spec-05-crew-review.md`) found no wrong table or ID names this time; its blockers were deeper: a permissive RLS policy that would be ORed with the workspace policy and restrict nothing, interviewers with no access to the CV their plan cites, a status column that a failed run would leave stuck, prep checkpoints that candidate deletion would leave behind, and a missing planned duration that spec 06 relies on. Plus an 11-row alignment table between specs 05 and 06.
- **Rev 2:** visibility enforced in services (RLS stays workspace-only), interview-scoped CV reads, status derived from the latest run (the `rubric.draft` pattern), runs deleted with the candidate, shared `SourceRef`/`KeyPoint`/`ProfileFactId` owned by spec 05 and imported by spec 06, question kinds for the technical/behavioural mix (FR-406), company policy loaded by the planner, a seeded plan for the E2E exit gate. Spec 06 got the matching edits (rev 2.1). Counts: spec 05 16 requirements / 97 criteria / 14 tasks; spec 06 36 / 246 / 32; both traceable with no uncited criteria or dangling IDs (script check).
- **Lesson:** a brief that names the codebase's real conventions removes the shallow errors; a clean-context reviewer still finds the design errors, which need the code read, not just searched.

### 2026-11-15 · Spec 05 tasks 0–4: decisions confirmed, contracts, schema with RLS, repositories, pure plan functions

- **Asked:** "confirm" (D1–D4, D6, D8–D10 as proposed), then build.
- **Kiro features:** spec-driven execution (task 0's Verify is a `git grep` showing no decision left open); a `general-task-execution` sub-agent implemented tasks 1–4 in a clean context from the spec alone, then I reviewed the security-critical SQL (policies, grants, triggers) before committing.
- **What came out:** permissions `interviews.read`, `interviews.manage`, `plans.edit`, nine error codes, shared `SourceRef` / `KeyPoint` / `ProfileFactId` (spec 06 imports them), interview and plan schemas with the FR-406 limits; migration `0012_interview_prep.sql` with five tenant tables, workspace-only RLS (plan visibility is decided in services, D3), composite FKs, `interviews_guard` (SQLSTATE KV002/KV003) and a trigger that locks the rubric version on scheduling; Scope-only repositories; `@ii/ai/safety` and `@ii/ai/prep` light entries (a test mocks `openai` and LangGraph to throw, proving they don't load); `mergePlanItems` (pinned, edited, human and deleted items always survive; property-tested over 500 runs) and template questions for uncovered must-haves and CV claims.
- **Choices the spec left open, now recorded in tasks.md:** a claim template targets the requirement sharing the most words with the claim (then the first must-have); carry-over follows design.md (latest earlier plan); cancelling a started interview must answer `INTERVIEW_STARTED` (task 5 checks status first).
- **Verification:** `pnpm lint` and `pnpm typecheck` 11/11; `pnpm test`: shared 22, validation 42, ai 197, web 58 and the rest; CI-mode `pnpm test:integration`: database 102 + 1 skipped, web 210, worker 17, ai 23, storage 9, realtime 7; format and licences (158, no new dependencies) pass.

### 2026-11-15 · Spec 05 tasks 5–8: scheduling and plan APIs, prep-run start, planner validation

- **Kiro features:** a `general-task-execution` sub-agent built tasks 5–8 from the spec and the existing patterns (`withApi`, `requireVisibleRole`, `draftRubricWithAi`); the **isolation completeness test** forced an entry for every new route (22 entries, 66 tests, including B's IDs hidden in the body of a request on A's own resources); I reviewed the runner change and the audit guard before committing.
- **What came out:** 14 route/method pairs under `/api/v1/workspaces/[workspaceId]/interviews/**` and `applications/[applicationId]/cv-analysis`, each with one permission; an access helper that decides plan visibility in services (D3); the AI-off path (templates only, `AI_NOT_CONFIGURED` after the visibility check); the `interview.prep.start` worker job (idempotent, records `start_error_code` instead of a stuck status); planner validation in code with two fast-check properties (every kept source resolves; protected-topic questions are always blocked).
- **Bugs found and fixed on the way:**
  - A workflow registered without its graph failed on every attempt until the dead-letter queue; `WorkflowRunner` now ends such a run at once as `WORKFLOW_UNAVAILABLE` and releases its budget reservation.
  - The audit metadata guard matched `cv` anywhere in a key, so `rubricVersionId` ("ri**cV**ersion") was refused at runtime. Short words (`cv`, `key`, `url`) now match as whole words of the key; `cvText`, `apikey`, `signedUrl` are still refused (new tests both ways).
  - With AI off, a plan never recorded a CV profile, so claim templates and the interview CV route could never work; templates now pin the candidate's latest profile.
- **Verification:** `pnpm lint`, `pnpm typecheck` 11/11; `pnpm test` 10/10 (ai 215, web 63); CI-mode `pnpm test:integration`: web 311, database 102 + 1 skipped, worker 22, ai 23, storage 9, realtime 7; format, licences (158) and `pnpm eval --fixtures` pass.

### 2026-11-15 · Spec 05 tasks 9–11: Interviews screens wired, prep workflows on fake providers, AI plan UI

- **Kiro features:** a `general-task-execution` sub-agent built tasks 9–11 and ran the `ui.md` screenshot workflow at 1440 px and 390 px (`capture-app.mjs`, `capture-phone.mjs`), extending both scripts to schedule an interview through the dialog and delete it afterwards; I reviewed the screenshots and two spec gaps it reported, and fixed both.
- **What came out:** the Interviews board, the schedule dialog, the Dashboard schedule and "Next up", the candidate profile's Interviews and "CV vs requirements" panels and the new prep page all read real data (demo `INTERVIEWS` and `dates.ts` deleted); the false "Candidate notice: Sent with the invitation" tile is gone. Three agents (`coverage_analyst`, `question_writer`, `answer_guide`) and two workflows (`interview.prep`, `interview.cv_analysis`) with `RlsCheckpointSaver`, one repair, fail-closed safety and an idempotent `persist`; 17 fake-provider tests (blocked question, invalid sources, budget, "Generate more", regenerate, classifier down, injection CV, cancelled interview, spans carry no content). Screenshots: `docs/kiro/media/spec-05-*.png`.
- **Fixed after review:**
  - The repeat rule allowed one question per (target, first source), so a role with three requirements could never reach the default 8 questions (FR-406). Now up to 3 per pair for generated questions (`MAX_PER_TARGET`), still 1 for templates; identical wording is always a repeat. Req 8.2 and design.md updated to match.
  - Template questions said "Must-have requirement without evidence in the CV" before the CV was ever compared. They now say "the CV hasn't been compared with it yet" until there's coverage (tests both ways).
  - The sub-agent found that running "Generate plan" twice emptied the plan (the merge retired every AI item and then dropped the identical new ones as repeats); a replaceable item the new run proposes again now stays, with its ID.
- **Not seen on screen:** the AI-on states (generating, polling, failures, the regenerate dialog) are covered by API tests only, because the dev server runs with `AI_DISABLED=1`.
- **Verification:** `pnpm lint`, `pnpm typecheck` 11/11; `pnpm test` 10/10; CI-mode `pnpm test:integration`: web 312, database 102 + 1 skipped, ai 41, worker 22, storage 9, realtime 7; format, licences (158) and `pnpm eval --fixtures` pass.

### 2026-11-15 · Spec 05 tasks 12–13: seeded plan, prep-agent evals, the prep journey in Playwright

- **Asked:** implement tasks 12 and 13 exactly as the spec says, with no paid call (12.4, the live eval run, stays open until the owner approves it).
- **Kiro features:** spec-driven execution (each sub-task's Verify line run before ticking); the **UI screenshot hook** fired on the prep-page and coverage-panel edits, so both capture scripts ran at 1440 px and 390 px and the new seeded screens were reviewed against `ui.md`; the **prompt-change hook** was checked and already covers the three new prompts (its matcher is the whole `packages/ai/prompts/` folder and it runs every suite); Playwright for the E2E journey.
- **What came out:**
  - The demo seed now has four interviews (one cancelled) and one plan with `origin = seed`, built on a synthetic CV whose profile facts point at spans of its text. The seed runs the plan through the planner's own validator and the blocklist, so a citation that doesn't resolve fails the seed instead of being stored. A second run adds nothing.
  - Eval suites for the coverage analyst, question writer and answer guide on 15 hand-written, labelled cases, including the four fixtures Req 14.4 names and deliberately flawed recorded outputs (a made-up fact ID, a family question, an age-related key point, a repeated question), so the baselines sit below 1 and a worse prompt shows up.
  - `tests/e2e/interview-prep.spec.ts`: the new-workspace journey (templates, own question, edit, pin, delete, reorder, sources, the interviewer's view), the seeded plan (gaps, claims, citations, the CV span, the profile's coverage panel, the hiring manager's empty view) and both prep pages on a phone.
- **Found on the way:**
  - With AI off, a fresh workspace can never have a parsed CV, so "open the CV at the span" needs the seeded plan. The CI e2e job now runs `pnpm db:seed` (its only change).
  - The coverage panels said "AI generated" for any stored coverage, which would have labelled hand-written seed content as AI (Req 7.2). They now say "Seeded" for a seeded plan.
  - The screenshot scripts found "their" interview through the "Open briefing" link, which picks the soonest interview; with seeded interviews that could be the seeded one, and the script would then add its test questions to the seeded plan. They now find it by its note.
- **Verification:** `pnpm lint`, `pnpm typecheck` 11/11; `pnpm test` 10/10; CI-mode `pnpm test:integration` 6/6 (web 315 with the new seed test); format, licences (158), `pnpm eval --fixtures` (6 suites); `pnpm db:seed` twice (second run +0); `pnpm test:e2e` 7 passed. CI confirmation follows the push.

### 2026-11-15 · Spec 05 exit gate passed in CI

- **Kiro features:** the **GitHub MCP server** read CI run 19's jobs; spec-driven execution (all tasks except 12.4 ticked from the CI result).
- CI run 19 on `18f67d0` passed every job: lint, typecheck, unit, licences and fixture evals; integration on PostgreSQL + SeaweedFS; and the Playwright E2E with the new `interview-prep.spec.ts` (new workspace journey, seeded plan with gaps, claims and a citation on every question, an interviewer who sees only their assigned interview, a hiring manager who sees no plan content, and the phone layout). Checked through the GitHub MCP server.
- Spec 05 in numbers: tasks 0–13 done except 12.4 (one live eval run per prep agent, paid, waiting for approval); 9 commits; 3 agents, 2 workflows, 14 route/method pairs, 6 eval suites in total.

### 2026-11-17 · Spec 06 task 0: owner decisions confirmed

- **Asked:** "confirm" to the twelve open spec 06 decisions, as proposed: browser sign-in with PKCE and `bearer` sessions (D1), only the assigned interviewer runs a session (D2), explicit agreement by default with placeholder wording (D3), retention 90 / 365 / 7 days (D4), 3 to 5 suggestions (D7), no plan doesn't block (D10), End prompt after 5 minutes of silence (D11), no transcripts or recordings for hiring managers (D15), synthetic personas only (D17), practice limits 15 min / $0.50 / $3 a day (D18), unsigned per-user NSIS installer on GitHub Releases (D23), lost access stops recording after 5 minutes (D24).
- **Kiro features:** spec-driven execution (the twelve decisions recorded in `requirements.md`; task 0's own Verify line is a `git grep` that returns nothing open).
- **What came out:** each decision marked confirmed in `requirements.md`; nothing changed, so `design.md` and `tasks.md` stay as written. Task 0's Verify (`git grep -n "Pending product-owner confirmation"` on `requirements.md`) returns nothing.
- **Next:** task 1, the capture and latency spike; its live measurement (1.4) is a paid call and waits for approval, and 1.5 needs a two-person room recording.

### 2026-11-17 · Spec 06 task 1: capture and latency spike; the latency budget failed as designed

- **Kiro features:** spec-driven execution (the paid spike, owner-approved, is the spec's own task 1); the findings went into ADR-level decisions (D8/D14/D27–D29 revised) and into steering `ai-sdk.md` (the exact realtime-transcription calls, so later code never guesses them); the latency budget honestly reported as failed, which is what the task's stop rule asked for.
- **Asked:** run the whole of task 1, with the paid run approved; then "the audio should be more realistic, something like a natural assistant voice" (fixtures regenerated with OpenAI TTS, `cedar` and `marin`), and the practice page and the desktop app must share the dashboard UI (D30).
- **What came out:** `spikes/desktop-capture/` (its own pnpm root, outside the workspace, nothing imports it): an Electron 45 app for capture and content protection, a "generic call window" that plays the candidate from a separate process, a latency script and four probes. The exact realtime-transcription calls (client secret, Node and browser connections, events, speaker labels) are now in `ai-sdk.md`.
- **Findings:**
  - Loopback and mic capture work as two channels on Windows 11 build 26300; content protection hides the live window from a screen capture (100 % → 0 % of its pixels), and a self-check can tell.
  - Echo: on speakers, the meeting app's audio reaches the mic and the echo canceller can't remove it (no reference); speech-to-text recovered 98 % of the candidate's words from the mic channel. Proposed fix: a headphones warning from a channel comparison, and dropping mic segments that duplicate a concurrent system segment (D28).
  - `gpt-live-transcribe` has no server VAD and realtime sessions give no speaker labels (provider docs, confirmed in the run). With our own VAD at 500 ms, end of speech → final text is 1.05 s p50, 1.28 s p90; natural pauses inside answers (up to 660 ms) split answers, so the turn-end rule moves to the client's silence measure (D8 revised, `TURN_GAP_MS` 900).
  - The model calls missed the budget: with default reasoning, `gpt-6-luna` suggestions took 6.8–13.9 s and the `gpt-5-nano` classifier 14.5–24.6 s; even a one-word answer costs 1.1–1.4 s from here. Reasoning off, streamed suggestions checked one by one as they complete, and the priority tier bring the first checked suggestion to T0 + 1.9–2.1 s, about 3.2–3.5 s after the candidate stops (D27, D14 revised).
  - In person: labelling each piece by voice with two reference clips was 6/6 right on a synthetic room in 2.6–3.3 s per piece (D29); the labelling model is deprecated from 26 Feb 2027.
- **What went wrong and how it was fixed:** The IDE's integrated terminal sets `ELECTRON_RUN_AS_NODE`, which made Electron start as plain Node (`require("electron")` returned a path); `run-electron.mjs` clears it. Chromium applied echo cancellation, noise suppression and gain control to the loopback track by default; the spike turns them off for the system channel. The first latency summary mixed mid-answer pieces with turn ends; the analysis now takes ground truth from the audio itself.
- **Spend:** about $0.05 (STT, TTS fixtures, model probes, file transcription).
- **Waiting for the owner:** confirmation of D8/D14 (revised) and D26–D29; a headphones run (1.1) and a real two-person room recording (1.5).

### 2026-11-17 · Spec 06: decisions confirmed, a realistic simulated candidate, UI previews

- **Kiro features:** spec-driven execution (the confirmed decisions applied across all three spec documents); steering `agents.md` gained the D31 persona behaviours before any code; the screenshot workflow from `ui.md` (four widths, no console errors).
- **Asked:** "okay, proceed" on the spike's proposals (D8 and D14 revised, D26–D29); "make sure that the ai interviewee is like a real person, if there is a question out of context, he respond like a real person do"; and screenshots of the desktop app and the browser practice page.
- **What came out:**
  - The confirmed decisions are applied in all three spec documents: the client-measured turn end (`silenceMs`, 900 ms), the measured latency budget (first checked suggestion within 4 s, the full list within 5 s), `gpt-live-transcribe` with client VAD, streamed suggestions checked one by one on the priority tier, the echo drop and headphones warning, in-person labels with reference clips. The practice page gets `microphone=(self)` (the site-wide policy blocks the microphone).
  - D31: the simulated candidate behaves like a person in an interview (small talk, clarifying questions, a polite steer back from off-topic questions, a polite deflection of protected-topic questions, admitted gaps, always in character, instruction-like text treated as speech), with an eval case for each behaviour in task 14.1.
  - Previews on demo data (D30, one UI): shared live panels in `apps/web/src/components/live/` (transcript, suggestions with sources and key points, coverage with solid ink bars, persona card), the practice page inside the app shell and the desktop live window in normal and compact sizes. Development-only routes; tasks 12–14 move the panels to `packages/ui/src/live/` and connect them. Screenshots: `docs/kiro/media/spec-06-preview-*.png`.
- **Verification:** `pnpm --filter @ii/web typecheck` and `lint` pass; `node tests/e2e/capture-live.mjs` at 1440, 390, 1280 and 420 px with no console errors.

### 2026-11-17 · Spec 06 tasks 2–3: shared contracts, schema with RLS (0013), repositories

- **Asked:** "proceed with all of the rest pls, commit, don't push till i say so, and log".
- **Kiro features:** spec-driven execution (tasks 2–3 ticked with the exact commands); **property-based testing** (two of the 21 new database tests are fast-check properties); the migration's RLS checked against the workspace policy pattern the earlier migrations set.
- **What came out:**
  - Task 2: the live contracts in `@ii/validation` (`live.ts`: suggestions, coverage, claims, weak spots; `realtime.ts`: every socket message with its limits, re-exported by `apps/realtime`; `api/sessions.ts`, `api/practice.ts`, `api/desktop.ts`; `desktop-ipc.ts`), five permissions and 14 error codes in `@ii/shared`, default notice wording and capture settings, `AI_FAKE` with `aiMode()`, the realtime timing defaults from the spike, and seven job names with ID-only payloads.
  - Task 3: 18 tables in migration `0013_live_copilot.sql` with composite foreign keys, column-level grants, workspace RLS, four triggers (session status machine, consent bound once, suggestion moves, segment references from the same session) and the backfill of notice v1 and settings; repositories for capture settings, sessions and consents, the live tables and media. New workspaces get notice v1 and settings in the same transaction.
- **Choices recorded in tasks.md:** the live source union is separate from spec 05's plan `SourceRef`, so plans can't accept transcript sources; no `FORCE ROW LEVEL SECURITY`, as in 0006–0012.
- **What went wrong and how it was fixed:**
  - The migration failed on the local database: it uses WIN1252, and a `→` inside a PL/pgSQL body can't be stored (22P05). Migration SQL is now ASCII only.
  - FORCE RLS also binds the table owner, so the migration's own backfill was refused; dropped, matching the earlier migrations.
  - Requiring `STT_MODEL_REALTIME` whenever AI is on broke workspace creation in the AI integration tests (500 from env validation). Only the token routes need it, so they will refuse instead.
  - Known local-only failure: `seed.int.test.ts` stores "★" from a seeded CV, which the WIN1252 local database refuses; CI runs PostgreSQL with UTF-8.
- **Verification:** `pnpm lint`, `pnpm typecheck` 11/11; `pnpm test`: shared 27, validation 60, ai 221, web 69 and the rest; `pnpm --filter @ii/database test:integration`: 122 pass, 2 skipped (21 new, 2 fast-check properties); web integration 297 pass with the two AI files re-run after the env fix (15 pass); format passes.

### 2026-11-17 · Spec 06 tasks 5–11: live runs, the realtime copilot, claims, terms and actions

- **Asked:** continue spec 06 — build the live copilot graph: runs, the realtime service, copilot turns, claims, term explanations, actions and the practice loop.
- **Kiro features:** spec-driven execution (tasks 5–11 ticked); steering `architecture.md` ("routing is in code, not the LLM"; the turn is plain code, not a LangGraph graph — recorded in `tasks.md` as a decision); steering `ai-sdk.md` (the exact priority-tier call and streaming check per suggestion); the **`evals-on-prompt-change` hook** fires on every live prompt edit.
- **What came out:**
  - Task 5: live runs (`startLive`, one invoke per turn with a child budget, `finish` deletes the run; no checkpointer, D13), `@ii/ai/stt` for client secrets, text-to-speech through the gateway with its cost from the audio actually received, and live call options (`reasoning: none`, priority tier) passed to OpenAI (D27).
  - Tasks 6–11: the realtime service now joins sessions (assignment, ownership, bound consent; 4403 otherwise), replaces older sockets (4409), re-checks identity every minute, replays the last two minutes, and feeds dashboards status only. The copilot turn streams suggestions and checks each one on its own as soon as it is complete; coverage and claims run alongside; plan or requirement questions appear if nothing passed after 2.5 s. Contradictions use the fixed neutral template. Term explanations use the term and the role only and are cached. Notes, flags and suggestion actions are idempotent.
  - The practice loop already runs on the socket: a typed question gets a spoken answer from the simulated candidate, and the copilot runs when playback ends.
  - `AI_FAKE=1` has a fixture-driven fake for every live agent, so tests and the demo show suggestions, coverage and a clash with no paid call.
- **Choices recorded in tasks.md:** the turn is plain code, not a LangGraph graph (linear, no checkpointer, per-suggestion publishing); generation starts when the turn is confirmed, which the spike shows costs no latency.
- **What went wrong and how it was fixed:**
  - The first `suggest` generator released checked suggestions only after the whole stream ended, which would have undone D27; it now uses a small queue and yields each one as its check passes.
  - Practice segments were stored with fractional milliseconds (`performance.now()`) into an integer column; rounded.
  - A `playback_done` sent right after `audio_end` arrived before the server stored the answer, so the copilot never ran; early ones are remembered.
  - Two server-made segments could get the same sequence number and the second was silently dropped; they now come from an in-memory counter above the client range.
  - The practice prompt had a variable in its instructions, which the prompt registry refuses (it would break the cached prefix); moved to the input.
- **Verification:** `pnpm lint`, `pnpm typecheck` 11/11; `pnpm test`: ai 245, realtime 14, web 70, validation 60 and the rest; `pnpm --filter @ii/ai test:integration` 42 pass (3 skipped); `pnpm --filter @ii/realtime test:integration` 15 pass; `pnpm eval --fixtures` passes.

### 2026-11-17 · Spec 06 tasks 12–15: the practice interview in the browser, end to end

- **Asked:** continue spec 06 — the practice interview (M17, the judges' demo) running end to end in the browser.
- **Kiro features:** spec-driven execution (tasks 12–15 ticked); the **UI screenshot hook** fired on the practice page (`capture-practice.mjs`, 1440 and 390 px); the isolation suite gained the practice routes (including the 503-vs-404 order bug it caught); the shared live panels moved to `@ii/ui/live` per D30.
- **What came out:**
  - The judges' path works: Interviews → "Practice interview" → pick a role, a simulated candidate and weak spots → interview by voice or by typing. The candidate answers aloud like a person (small talk, then a deliberate contradiction with its CV), and the copilot shows cited suggestions with "What a good answer includes", coverage and a neutral clarification question. End shows the review placeholder until spec 03.
  - Practice API: three seeded fictional personas, a persona-writing workflow, start / token / end / read routes with the daily cap and owner-only access, all in the isolation suite.
  - `@ii/ui/live`: the transcript, suggestions, coverage and persona panels, now shared by the practice page and the desktop preview (D30).
  - Daily `practice.purge` and `term_cache.purge` jobs, with a narrow definer function (migration 0014) that lists workspace IDs for scheduled sweeps.
- **What went wrong and how it was fixed:**
  - The local seed failed on "★" in a seeded CV (the local database is WIN1252, the same cause as the seed test); reworded as "rated 4.8 stars".
  - Reporting "AI not configured" before checking the role would have answered 503 instead of 404 for another workspace's role; the role check comes first now (the isolation suite caught the order).
- **Verification:** `pnpm lint`, `pnpm typecheck` 11/11, `pnpm test` (ai 245, web 70, realtime 14 and the rest); web integration (practice, isolation, api) 231 pass; worker 24, realtime 15, database 123 (2 skipped); end-to-end practice in fake mode at 1440 and 390 px with no console errors (`tests/e2e/capture-practice.mjs`).

### 2026-11-17 · Spec 06 task 4: eval suites for the copilot and the simulated candidate

- **Asked:** continue spec 06 task 4 — write fixture eval suites for the live copilot and the practice candidate.
- **Kiro features:** spec-driven execution (task 4 ticked); the **evaluation harness** (`pnpm eval --fixtures`); the **`evals-on-prompt-change` hook** will run these suites on every future prompt edit; steering `safety-and-privacy.md` (the prompt-injection cases: instructions in a CV, instructions spoken aloud — both tested to do nothing).
- **What came out:** three fixture suites with recorded replies. `copilot.suggest` checks that every kept suggestion is cited, made-up IDs, mismatched quotes, protected topics and duplicates are dropped, and instructions planted in a CV or spoken in the transcript never come back. `copilot.claims` checks grounding and the neutral clash wording. `practice.candidate` has one case per D31 behaviour (small talk, an unclear question, an off-topic question, a protected topic, a question beyond the persona, instruction-like text, a normal answer).
- **Verification:** `pnpm eval --fixtures`: 9 suites pass; baselines recorded for the 3 new ones only (the others were restored after `--update-baseline` rewrote their timestamps).

### 2026-11-17 · Spec 06 tasks 18–21: capture settings, briefing, consent, sessions and recording upload

- **Asked:** continue spec 06 — the capture settings screens, the desktop app's server side, and chunked recording upload.
- **Kiro features:** spec-driven execution (tasks 18–21 ticked); steering `safety-and-privacy.md` (consent on the current notice, bound once per session; transcripts and recordings never shown to hiring managers); the **isolation suite** gained every new route; `coding-standards.md` (idempotent, retryable upload jobs with the hash verified per chunk).
- **What came out:**
  - Settings → "Recording & consent" for owners: the notice kit (labelled "not legal advice"), the "transcribed, not recorded" wording, consent mode, retention, practice caps, the monthly live-minute quota and the longest session. A notice change creates a new version; running sessions keep theirs. "Copy notice line" on the interview page puts the current invitation line on the clipboard.
  - The desktop app's server side: assigned-interview list, interviewer-only briefing (no score, rating or ranking), consent on the current notice, session start that binds the consent once, transcription tokens, events, end, the session record and retry. All in the isolation suite.
  - Recording upload in chunks: presigned URLs with the size signed, re-upload of missing chunks, and worker jobs that verify every chunk's hash, assemble the recording, complete or fail the session, and sweep abandoned ones.
- **What went wrong and how it was fixed:**
  - The monthly live-minute quota was checked only when a session started, through a raw query in the web service; it is now a repository function and also stops new transcription tokens.
  - The web test that scans `@ii/ai` imports timed out once under the full parallel run (it passes in under a second alone); it has a 30 s limit now.
- **Verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test` (32 tasks); `pnpm prettier --check .`; web integration 395 pass; worker integration 29 pass; database integration 123 pass (2 skipped); `tests/e2e/capture-settings.mjs` at 1440 and 390 px with no console errors.

### 2026-11-17 · Spec 06 task 22: the desktop app shell

- **Asked:** continue spec 06 task 22 — the Electron desktop app: browser sign-in, the briefing, the today list and the settings.
- **Kiro features:** spec-driven execution (task 22 ticked); steering `architecture.md` (thin client; the page has no Node access, only a checked bridge); the build's own secret scan; the desktop Electron E2E smoke test; steering `ui.md` (theme tokens moved to `packages/ui`, shared by both apps).
- **What came out:** `apps/desktop`, an Electron app with the dashboard's look (the theme tokens now live in `packages/ui` and both apps import them). Sign-in goes through the system browser with PKCE; the session token is encrypted with the OS key store and stays in the main process. Today lists the interviews you're assigned to; the briefing shows the plan with sources and key points, the must-haves and the notice version, with no score anywhere; Settings remembers the microphone. The page has no Node access and talks to main through a small checked bridge.
- **What went wrong and how it was fixed:**
  - The build's secret scan found the provider key's variable name in the main bundle: importing the `@ii/validation` root pulled in the server env schema. The app now imports narrow entries, and the scan stays in the build.
  - Electron wouldn't start from the IDE's integrated terminal because the terminal sets `ELECTRON_RUN_AS_NODE`; a small launcher (`run-electron.mjs`) and the smoke test clear it.
  - The smoke test hung at launch: the app path ended in a backslash, which escapes the closing quote of a Windows argument.
  - `URL.origin` is `"null"` for custom schemes in Node, so the sender check compared scheme and host instead.
  - Electron's `net.fetch` hides the `Location` header of a manual redirect; the dev-only sign-in follower uses Node's `fetch`.
  - Moving the tokens broke the colour-contrast test, which read `globals.css`; it reads the shared theme now.
- **Verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test` (35 tasks); `pnpm --filter @ii/desktop test` 18; `pnpm --filter @ii/desktop test:e2e` 1 (Electron, stubbed API); `pnpm licenses:check`; `pnpm test:hooks`; the web settings page re-captured at 1440 and 390 px with no console errors after the theme move.

### 2026-11-17 · Spec 06 task 23: capture, audio check, consent and direct transcription (partly)

- **Asked:** continue spec 06 — implement capture mode selection, the audio check, the consent gate and live transcription.
- **Kiro features:** spec-driven execution (task 23 ticked with results and a "not built yet" note for D29); steering `architecture.md` (audio never passes through our server, short-lived tokens only, ADR-009) and `safety-and-privacy.md` (consent gate is mandatory, records who confirmed and when); Playwright E2E for the audio check with a generated tone (fake microphone).
- **What came out:** the desktop app can now run a session. Setup picks video call or in person; the audio check shows a meter per channel and passes each after 2 seconds of sound, warns about headphones and low disk space, and sends nothing anywhere. The consent screen shows the workspace's script and notice; declining ends without capture. Start opens only when everything has passed. During the session a hidden window captures the audio, main transcribes each channel directly with the provider (a short-lived secret per channel, renewed before it expires), drops echo from the speakers, and sends only the text to the realtime service.
- **Not built yet:** automatic speaker labels in person (D29). They need file transcription with the provider key, which the app doesn't hold, and routing audio through our server would break the rule that audio never reaches it; the owner's room recording (task 1.5) is also still to come. In person, pieces show as "Speaker?" for now.
- **What went wrong and how it was fixed:**
  - The first end-to-end run "passed" the audio check too early: `getByText("Passed")` matched the hint text "each channel has passed" (Playwright matches substrings, ignoring case). The locator is exact now, and the screenshot shows the real pass.
  - Picking a mode waited for the running check to stop before the radio changed, so a fast click didn't take; the mode now changes at once and the check stops in the background.
  - Chromium's default fake microphone only beeps, too briefly to hold a 2-second check; the test generates its own tone pattern and plays it through `--use-file-for-fake-audio-capture`.
- **Verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test` (35 tasks); `pnpm --filter @ii/desktop test` 38; `pnpm --filter @ii/desktop test:e2e` 2 (run twice); `pnpm licenses:check`; `pnpm test:hooks`.

### 2026-11-17 · Spec 06 task 24: recording, encryption, upload, pause and lost access

- **Asked:** continue spec 06 — implement local recording, encryption, chunked upload, pause/resume and what happens when access is revoked.
- **Kiro features:** spec-driven execution (task 24 ticked with a "not built yet" note for the device-failure restart); steering `safety-and-privacy.md` (local copy encrypted, deleted only after checksum-verified upload, paused periods not recorded or transcribed); `coding-standards.md` (idempotent worker jobs, retryable upload).
- **What came out:** the desktop app records each channel in 10-second chunks, encrypts every chunk on disk with a per-session key held by the OS key store, and after End uploads them straight to storage, re-sending whatever the server says is missing. The local copy is deleted only once the server has verified the whole recording. Pause records and sends nothing and shows up as a gap in the session record. If the network drops, recording goes on; if access is revoked, live text stops at once and recording ends within 5 minutes, and uploads wait until the same person signs in again. Unfinished uploads resume when the app starts.
- **What went wrong and how it was fixed:**
  - The first end-to-end run uploaded the record but no audio: End cleared the running session before the recorders delivered their final chunks, so those chunks were dropped. The ending session now stays reachable until the capture window confirms it has stopped, and a unit test covers it.
  - The end-to-end test thought it was back on the interview list too early, because the candidate's name also appears in the live header; it now waits for the list's own button.
- **Not built yet:** offering to restart capture after a device failure (the failure is shown and logged).
- **Verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test` (35 tasks); `pnpm --filter @ii/desktop test` 48; `pnpm --filter @ii/desktop test:e2e` 2; `pnpm licenses:check`; `pnpm test:hooks`.

### 2026-11-17 · Spec 06 task 25: the live window and End & sync

- **Asked:** continue spec 06 — build the compact always-on-top live window, the screen-sharing exclusion, the silence detector and the End & sync screen.
- **Kiro features:** spec-driven execution (task 25 ticked); steering `ui.md` (calm and glanceable, keyboard shortcuts, no score shown live); the **UI screenshot hook** fired on screen saves and was run once the app was up.
- **What came out:** the desktop live view now has a compact always-on-top mode, hides itself from screen sharing only once the session starts, flags moments, pauses, asks after 5 minutes of silence whether the interview is still on, and ends on an End & sync screen that shows what was captured and confirms the upload. Before Start, a self-check confirms that this computer really hides the window from screen sharing; if it can't, the interviewer must acknowledge a warning first.
- **What went wrong and how it was fixed:**
  - The first self-check looked at the window's own thumbnail and always said "visible": Windows renders window thumbnails even for protected windows. It now captures the window's area of the whole screen with protection off and on and compares the two, which matches what the capture spike measured.
  - A unit test showed that lasting warnings (lost access, maximum length, long silence) vanished 100 ms later, replaced by the next level update; they're now kept until their cause ends.
  - The top navigation stayed clickable during a session, which would have left the live view; it's hidden while live.
  - On a heavily loaded run the recorders took more than 5 seconds to flush at End and the final chunks were missed; End now waits up to 15 seconds.
- **Verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test` (35 tasks); `pnpm --filter @ii/desktop test` 52; `pnpm --filter @ii/desktop test:e2e` 3 (run three times); `pnpm licenses:check`; `pnpm test:hooks`.

### 2026-11-17 · Spec 06 task 27: the dashboard after a session

- **Asked:** continue spec 06 — show interview status on the dashboard, the session record and consent summary on the interview page, and the recording player.
- **Kiro features:** spec-driven execution (task 27 ticked with results and screenshots); steering `ui.md` (the interview page follows the existing card and panel layout); the **UI screenshot hook** triggered and `tests/e2e/capture-session.mjs` reviewed; MCP Postgres to verify session rows.
- **What came out:** the Interviews board labels running sessions "In progress" or "Syncing", explains failed ones in plain words, and updates as sessions move without a reload. The desktop card says whether the desktop app is signed in and when it was last used, and links to the download once one is published. The interview page has a Session section with the record and the consent summary, and a player: both channels in step, click a line to jump there, paused gaps, flags and notes in place; "Transcript only" when recording was off. Playback links last 5 minutes and every access is audited. The demo workspace now has one finished session to look at.
- **What went wrong and how it was fixed:**
  - The seeded session's interview page returned "not found": real interviews always get an (empty) plan when scheduled, and the seeder had skipped it. The seeder creates the plan now and repairs the copy it made before.
  - The seeded session showed "Started today" for an interview held yesterday; it now starts at the scheduled time.
  - The screenshot script clicked "Open briefing" instead of the row's "Open" (Playwright matches part of a name); it matches exactly now.
- **Verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test` (35 tasks); web integration 405 pass; `tests/e2e/capture-session.mjs` at 1440 and 390 px with no console errors.

### 2026-11-17 · Spec 06 task 28: retention and deletion

- **Asked:** continue spec 06 — implement per-workspace retention jobs for recordings and transcript text, and wire candidate deletion to live copilot runs.
- **Kiro features:** spec-driven execution (task 28 ticked); steering `safety-and-privacy.md` (recordings follow retention, transcript text blanked not deleted, deletion cascades); `coding-standards.md` (idempotent, retryable daily jobs).
- **What came out:** two daily jobs apply each workspace's retention settings. Recordings past their retention are deleted from storage and marked deleted; transcript, claim and note text past its retention is blanked while the rows stay, so coverage, suggestions and claims still point at real segments. Deleting a candidate now also removes any live copilot run left from their sessions, and the candidate's storage folder already holds the session recordings, so they go with it.
- **Verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test` (35 tasks); worker integration 32 pass; database integration 123 pass (2 skipped); web integration 406 pass.

### 2026-11-17 · Spec 06 task 29: audit, isolation, properties and logs

- **Asked:** continue spec 06 — add the full audit event list, cross-workspace isolation tests for the realtime service, and the no-PII log check.
- **Kiro features:** spec-driven execution (task 29 ticked); **property-based testing** (single list of property tests); steering `safety-and-privacy.md` (no transcript, suggestion, CV or persona text in logs, traces or the audit trail); **agent hooks** (`isolation-tests-on-migration` fired when the new audit events were confirmed).
- **What came out:** a check that every audit event spec 06 lists is written under exactly that name; a test that a failed audit write takes the action down with it; a realtime test where one workspace's user sends another workspace's IDs in every kind of message; a single list of the property tests; and a check that, after a full live and practice replay, no transcript, suggestion, CV or persona text reaches the logs, the traces or the audit trail.
- **What went wrong and how it was fixed:**
  - `desktop.token_revoked` was never written: nothing revoked desktop sessions except the app's own sign-out. The desktop card now offers "Sign out the desktop app", which revokes them and writes the event.
  - The cross-workspace message test found that a coverage override could be stored for another workspace's requirement ID (nothing in that workspace changed, but the ID was kept). The live session now accepts only its own requirements and competencies.
- **Verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test` (35 tasks); web integration 409 pass; realtime integration 17 pass; realtime unit 16 pass.

### 2026-11-18 · Spec 06 task 31 (part): fake-mode E2E, the judges' path as a test, latency with recorded delays

- **Asked:** continue spec 06 — set up fake-AI E2E tests, make the practice interview a Playwright test, and measure end-to-end suggestion latency.
- **Kiro features:** spec-driven execution (task 31 partly ticked); **agent hooks** (`evals-on-prompt-change` hooked into the latency replay); steering `ai-sdk.md` (the realtime transcription flow and the debounce design); Playwright E2E for the judges' demo path.
- **What came out:** a fake-AI end-to-end setup next to the existing AI-off one (locally `pnpm dev:e2e:fake`, in CI a separate job that also starts the realtime service); the practice interview — the path judges take — is now a Playwright test; and a latency test replays the delays measured in the capture spike: the first checked suggestion arrives 3.1 s (p50) and 3.3 s (p90) after the candidate stops speaking, inside the 4 s budget, and a model too slow for the budget is covered by the fallback on time.
- **What went wrong and how it was fixed:**
  - Turning fake AI on for the whole E2E run would have changed screens the spec 05 tests check with AI off, so fake-mode tests are tagged and run separately.
  - The first practice runs timed out on this machine: the warm-up didn't compile the practice pages, and the first page load took over a minute. The warm-up compiles them now.
  - The test first expected coverage after small talk and a team question, but the fake only marks a requirement when the answer names it; it now asks about recent work first, and the answer cites the CV's PostgreSQL line.
  - In the latency test, later sessions fell back to plan questions at once: earlier sessions' live runs were still open and the workspace's concurrent-run limit refused new ones, which is the intended behaviour. Each measurement now uses its own workspace.
- **Verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test` (35 tasks); AI integration 42 pass (3 skipped); realtime integration 19 pass; `pnpm test:e2e:fake` 1 pass.

### 2026-11-18 · Spec 06: hidden from screen sharing at all times (D32), and two blockers researched

- **Asked:** "hide the copilot like Teams does when screen sharing — from the moment the app opens, not only during the live view." Two further blockers (desktop sign-in in automated tests, in-person speaker labels) were researched before continuing.
- **Kiro features:** spec-driven execution (D32 decision recorded in `tasks.md`); the `introspect` agent checked Electron's content protection docs; Context7 MCP used to look up Electron's `setContentProtection` and deep-link guide; research notes recorded in `tasks.md` for D29 and the sign-in flow.
- **What changed:** at the owner's request ("hide copilot like Teams when screen sharing"), the desktop app's window is now excluded from screen capture from the moment it opens, on every screen, not only in the live view; the briefing shows CV details too. On Windows 10 version 2004 and later the window is simply left out of a share (the same OS mechanism meeting apps use for their own controls); older Windows versions show a black area. The self-check before Start now leaves protection on, and it brings the window to the front while it looks, because a window covered by another one looked "unprotected" to it.
- **Research when blocked (notes, no code taken):**
  - _Desktop sign-in in an automated test._ Electron's deep-link guide and the way WebdriverIO's `triggerDeeplink` and Clerk's Electron SDK handle OAuth callbacks all deliver the `kivra://` link to the already running app through the single-instance hand-off. Our test does the same: the app hands it the sign-in URL, a separate browser signs in on the web app and reads the `kivra://auth` link, and the test passes it to the app as a second instance would on Windows.
  - _In-person speaker labels (D29)._ OpenAI's client-secret reference lists the diarizing transcription model for realtime sessions, so labels might come through a channel's own short-lived secret, with no API key in the app and no audio through our servers. The reference doesn't show speaker fields on realtime events and a community thread reports access errors, so it needs a small paid probe before building (owner approval). Labelling voices inside the app is ruled out: it would compute voice prints, which Requirement 8.6 forbids.

### 2026-11-18 · Practice sessions reachable again, and none left "In progress"

- **Asked:** "I can't find a practice session I ran earlier — there's no list of them."
- **Kiro features:** spec-driven execution (requirement 33.2 cited: only the person who ran a practice sees it; 33.1 cited: practice stays off the Interviews board); `coding-standards.md` (idempotent worker sweep job); the **agent hook** `isolation-tests-on-migration` fired after the new sweep function was added.
- **What came out:** the practice page now lists "Your practice sessions" — only the person who ran them sees them (Requirement 33.2), and practice stays off the Interviews board and every hiring list (33.1). A running session can be resumed and an ended one reopened for its transcript and review. Before this, a practice session could only be found again by its URL.
- **What went wrong and how it was fixed:** the new list showed two practice sessions from the day before still "In progress": when the browser closes mid-practice, nothing ended them, because the time limit runs on the open socket and the five-minute sweep only handled desktop sessions. The sweep now ends practice sessions still running five minutes past their 15-minute limit (`time_limit`), with a worker test.
- **Verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test` (35 tasks); web practice integration 7 pass; worker integration 33 pass; database integration 123 pass (2 skipped).

### 2026-11-18 · In person: who's speaking, line fixes and edits (rest of task 12, part)

- **Asked:** continue spec 06 task 12 — in an in-person interview, give the interviewer a way to tell the app who is speaking, and allow any transcript line to be corrected.
- **Kiro features:** spec-driven execution (task 12 progress noted, the D29 root cause recorded); steering `safety-and-privacy.md` (speaker labels are from the interviewer's action, not voice biometrics); realtime integration tests added for the new message types.
- **What came out:** in an in-person interview the interviewer now tells the app who is speaking with one click or one key (I for themselves, C for the candidate), and every new line gets that speaker. Any line can be switched between "You" and "Candidate" afterwards, and its text corrected in place; both changes are stored, audited and sent to everyone on the session.
- **What went wrong and how it was fixed:** looking at the hub showed that in person every line was labelled "Speaker?" and counted as "other", so no candidate turn ever reached the copilot: in-person sessions got no suggestions at all. With the speaker switch, the candidate's lines count as the candidate's and the copilot runs as it does on video calls. Automatic labels (D29) can replace the switch later.
- **Verification:** `pnpm lint`, `pnpm typecheck`, `pnpm test` (35 tasks); realtime integration 20 pass; web isolation and sessions 268 pass; desktop Electron E2E 3 pass.

### 2026-11-18 · Restart capture after a device failure (task 24.3)

- **Asked:** continue spec 06 task 24.3 — when the microphone or the call's audio drops mid-interview, let the interviewer restart capture without ending the session.
- **Kiro features:** spec-driven execution (task 24.3 ticked); research logged before coding (stack traces from MediaRecorder on joined WebM streams, Remotion's notes); the `tests-on-save` hook ran the desktop unit suite on each change.
- **What came out:** when a microphone or the call's audio drops out mid-interview, the live view keeps the alert up with "Restart capture"; restarting reopens the devices (falling back to the default microphone if the chosen one was unplugged) and the session carries on.
- **Research when blocked (notes, no code taken):** restarting the browser recorder starts a second WebM stream, and joined WebM streams only play up to the first part; Stack Overflow answers and Remotion's notes on MediaRecorder output agree that only the first chunk carries the header, and the usual fix is remuxing with ffmpeg or mkvmerge. Rather than add a remux step, the recorder now records a Web Audio node that the devices connect to, so a restart swaps the device behind it and the recording stays one continuous file.
- **What went wrong and how it was fixed:** the failure alert was sent once and replaced by the next level update a tenth of a second later, so a restart button would have vanished at once; the failure now stays until a restart or a new session.
- **Verification:** `pnpm --filter @ii/desktop test` 55; desktop Electron E2E 3 pass and the real-stack run 1 pass (the recording still plays on the dashboard).

### 2026-11-18 · Fake mode: interview plans work again

- **Asked:** "the prep plan is broken in fake mode — every Northwind interview shows 'The AI answer couldn't be used'."
- **Kiro features:** spec-driven execution (the fake provider's plan answers added so all spec 05 code-checks pass: known IDs, CV-quoted text, word limits, the technical/behavioural mix); `coding-standards.md` (integration test with the fake provider added to prevent regression).
- **What came out:** with `AI_FAKE=1`, scheduling an interview now gives a full prep plan (questions in the chosen technical and behavioural mix, CV coverage with quotes from the CV, a claim to verify and three key points per question) instead of "The AI answer couldn't be used". Local demos and fake-mode E2E runs show a real-looking plan, still with no paid call.
- **What went wrong and how it was fixed:** the fake provider had answers only for the live copilot and practice; the three plan agents got an empty object, which failed validation every time (every Northwind prep run on 18 Nov had failed with `PREP_INVALID_OUTPUT`). The fake now reads the IDs out of each agent's rendered input (requirements, competencies, CV facts, question indexes) and answers with those, so the plan's code checks (known IDs, quotes found in the CV, word limits, the mix) pass.
- **Verification:** new prep integration case with the fake provider (4 questions at 50% technical: 2 technical, 3 key points each, cited coverage); prep integration 18 pass; `@ii/ai` unit 247 pass; typecheck and lint clean. On the dev stack, a Northwind interview whose plan had failed went to "ready" with 8 questions and key points.

### 2026-11-18 · Live panels: keyboard shortcuts, term explanations, component tests (task 12)

- **Asked:** continue spec 06 task 12 — keyboard shortcuts for the suggestions, term explanations on selected text, manual coverage ticks in both apps, and component tests for the live panels.
- **Kiro features:** spec-driven execution (task 12 closed); steering `ui.md` (keyboard-operable, calm and glanceable); the safety filter's checks turned into a component-test guard (no live component shows a score, rating, ranking or verdict); axe accessibility checks on both layouts; the **UI screenshot hook** for the full and compact layouts.
- **What came out:** the interviewer can work the suggestions without the mouse (A asked, P pin, D dismiss on the focused or open question; F flags the moment), select a technical term anywhere in the panels to get a one-line plain explanation, or type one under the suggestions. Ticking a coverage row by hand now reaches the server in both the desktop app and the practice page. The live panels have their first component tests, including a guard that no live component shows a score, rating, ranking or verdict, and axe checks on the full and compact layouts.
- **What went wrong and how it was fixed:** the coverage rows had a working tick button in the shared panel, but neither app passed a handler, so manual ticks were never offered. Clicking an "Explain" button normally clears the text selection before the click lands; the button keeps the selection by cancelling its mousedown. On a phone the keyboard hint is noise, so it shows from tablet width up.
- **Verification:** `pnpm lint`, `pnpm typecheck`, unit tests (11 tasks, run at concurrency 3: two web tests time out at 20 s under full parallel load and pass alone); `@ii/ui` 16 pass; desktop Electron E2E 3 pass; practice fake E2E pass; screenshots at 1440 and 390 px.

### 2026-11-18 · Practice fallbacks tested (task 14.5)

- **Asked:** continue spec 06 task 14.5 — test the practice interview's fallbacks: speech synthesis down, candidate model down, and the scripted persona rescue.
- **Kiro features:** spec-driven execution (task 14.5 ticked); steering `architecture.md` (graceful degradation when providers fail; script fallback keeps the demo going); FakeLlmProvider scripted failure modes for the test.
- **What came out:** a test that runs a practice interview while things break: with speech down, the simulated candidate's answers still arrive as text; with the candidate's model down, the persona's scripted answer is used and marked "Scripted"; the next question works normally again. It also checks that nothing but text is stored for a practice session: no audio, no recording.
- **What went wrong and how it was fixed:** the first version of the failing provider only failed the plain completion call, and the candidate answer goes through the streaming call, so nothing failed. The test provider now fails both, and only when the latest question asks it to, since the whole conversation is sent on every turn.
- **Verification:** realtime integration 21 pass (4 files); realtime typecheck and lint clean.

### 2026-11-18 · README brought up to date

- **Asked:** "update the README — it still talks about the old features and doesn't mention fake mode or the desktop app."
- **Kiro features:** spec-driven execution (README checked against each spec's task list before writing); steering `hackathon.md` (the Frankenstein story section and the fake-mode note are there for the submission); the property-test list was verified against every file that imports fast-check.
- **What came out:** the README now matches the build: the features and roadmap tables show the AI engine, roles and candidates, interview preparation, the practice interview and the desktop app as built (ratings, reports and comparison not yet); new sections on fake mode (`AI_FAKE=1`, no key, no paid call) and on running the desktop app; the fake-mode commands, the desktop tests, the `apps/desktop` and `packages/ai` folders, and the hooks folder. `.env.example` documents `AI_FAKE`.
- **Verification:** each status checked against the specs' task lists; the property-test list checked against the files that import fast-check.

### 2026-11-18 · Spec 03 revision 2 (assessment agents)

- **Asked:** "rewrite spec 03 — it was drafted before specs 04–06 built the data model and agent runtime; it needs to match what actually exists."
- **Kiro features:** spec-driven development (`.kiro/specs/03-assessment-agents/` revised with EARS requirements, updated design and tasks; decisions D1–D15 and ADR-027 recorded; a `context-gatherer` sub-agent mapped every table, service and agent the previous specs built); steering `architecture.md` (assessment agents are registry config; routing is in code) and `safety-and-privacy.md` (evidence-first, no score from an LLM).
- **What came out:** spec 03 rewritten against the code specs 04–06 built: fifteen recorded decisions (D1–D15, ADR-027), four new requirements (analysis start and failure, practice review, evidence and quotes, visibility), a detailed design (nine tables, the score module with its properties, nine agents with output schemas, the workflow graph, routes with permissions, screens, a test matrix) and a task list with a verify step per task.
- **What changed from the first draft:** assessments belong to a session rather than an application, so practice sessions get the same review; questions are found in the transcript; notice and consent are already built by spec 06, so that task only checks them; the policy fills the planner hook spec 05 left open.

### 2026-11-18 · Spec 03 task 1: the score in code, permissions and schemas

- **Asked:** continue spec 03 — implement the candidate score as a pure function, the review and policy permissions, and the request/storage schemas.
- **Kiro features:** spec-driven execution (task 1 ticked); steering `product` and `agents.md` (the score is deterministic code, never an LLM, "Not assessed" never counts as zero); **property-based testing** (fast-check: the score's range, monotonicity and coverage behaviour, the five score properties in `hackathon.md`).
- **What came out:** the candidate score as a pure function (confirmed levels to points, weighted, "Insufficient evidence" under the coverage threshold, knock-outs only as flags), the review and policy permissions, six new error messages, and the request and storage schemas for policy, evidence and the report.
- **What went wrong and how it was fixed:** a threshold check written as a floating-point division would put "exactly 60 %" on the wrong side for some weight totals; the check compares integers instead, and the tests pin the boundary. Recruiters editing the policy depends on a switch in the policy itself, which a static permission map can't express, so it is a helper next to the map.
- **Verification:** shared 44 pass (15 for the score, five of them fast-check properties), validation 68 pass, typecheck and lint clean.

### 2026-11-18 · Spec 03 task 2: assessment tables, migration and repositories

- **Asked:** continue spec 03 — add the database tables for the full assessment: policies, verdicts, ratings, CV checks, scores and reports.
- **Kiro features:** spec-driven execution (task 2 ticked, schema decisions recorded in `tasks.md`); steering `architecture.md` (approved reports immutable, confirmed ratings changed only via audited change, composite FKs); the **migration hook** `isolation-tests-on-new-migration` fired on the new migration files; MCP Postgres used to verify RLS policies on the new tables.
- **What came out:** the database side of the review: versioned hiring policies, question-bank answers, assessments with their answer verdicts, CV checks, ratings, policy checks, draft and confirmed scores, report versions and comparison summaries. People's decisions are stored next to the AI's drafts, never over them, and the app's database role can only change the decision columns.
- **What changed on the way:** the design first gave the assessment row a status that included "queued", "running" and "failed". Writing the row only when the analysis stores its results is simpler and matches how spec 05 shows plan progress, so those three states come from the workflow run instead. SQLSTATE KV004 was already taken by spec 06, so the new triggers use KV008 and KV009; the design now says so.
- **Verification:** `pnpm db:migrate`; database integration 140 pass (17 new); the migration hook's web isolation suite 254 pass; typecheck and lint clean.

### 2026-11-18 · Spec 03 task 3: assessment policy screens and API

- **Asked:** continue spec 03 — the hiring-policy screens (coverage, weights, must-haves, knock-outs, languages, custom rules) and their API, and wire the interview planner to read the policy.
- **Kiro features:** spec-driven execution (task 3 ticked); steering `product` (the policy is versioned per workspace with per-role overrides) and `ui.md` (settings tabs follow the existing structure); the **UI screenshot hook** fired on the new tab; the isolation suite gained the six new routes.
- **What came out:** owners (and recruiters, if the owner allows it) set the assessment policy for the workspace and per role: the coverage a score needs, competency weights, must-haves, knock-out criteria, required languages with CEFR levels and plain-language rules. Every save is a new version with history. The interview planner now reads the saved policy, so its must-haves and rules shape the question plan.
- **What went wrong and how it was fixed:** the new settings tab didn't appear in the running app even though the page worked; the dev server had stopped noticing changes to files it had already compiled, and a restart showed it. The plan's stored policy version was an integer in spec 05, while the policy in force is now "workspace.role" (for example 2.1); the plan schema accepts both, so stored plans stay valid. The question-bank key-points editor has no screen to live on yet (the knowledge base has no UI), so only its API is in.
- **Verification:** web isolation 271 pass (six new entries); policy integration 7 pass; prep integration 19 pass; web unit 74 pass; typecheck and lint clean; screenshots at 1440 and 390 px.

### 2026-11-18 · Spec 03 task 4: assessment agents, prompts and fake answers

- **Asked:** continue spec 03 — implement the nine post-interview assessment agents with their prompts, and add fake answers for every agent so the demo runs without paid calls.
- **Kiro features:** spec-driven execution (task 4 ticked, all nine agents listed in the agent registry); steering `ai-sdk.md` (every agent uses the gateway; prompts are versioned files with the stable prefix first) and `architecture.md` ("agents are registry config"); **agent hooks** (`evals-on-prompt-change` fired on each new prompt file); `coding-standards.md` (CV and transcript are untrusted data, the `<data>` wrapper strips injected tags).
- **What came out:** nine agents that draft the post-interview review (answer verdicts, CV checks, a proposed level per competency, communication and required languages, policy checks, the report, a critic, and a comparison that never picks anyone), their prompts, and the code around them: pairing each question with its answer from the transcript, choosing key points from the question bank, plan or live suggestion, and finding every quote in the transcript or CV. In fake mode every agent answers from what its input contains.
- **What went wrong and how it was fixed:** the report and critic prompts first put the company's rules in the fixed instructions, which the prompt registry refuses (instructions must stay the same for every call so the provider can cache them); the rules moved into the input. Two test checks were wrong rather than the code: one compared one-letter words that the matcher ignores as noise, and a pattern meant to catch an "age" field also caught "language".
- **Verification:** `@ii/ai` unit 260 pass (13 new), eval fixtures pass, typecheck and lint clean.

### 2026-11-18 · Spec 03 task 5: the analysis workflow and when it starts

- **Asked:** continue spec 03 — wire the assessment agents into an analysis workflow that starts automatically after a session ends, with the five-minute sweep as a safety net.
- **Kiro features:** spec-driven execution (task 5 ticked, graph decisions recorded in `tasks.md`); steering `architecture.md` (LangGraph.js for the workflow; routing is in code, not the LLM; a re-run replaces the earlier review); `coding-standards.md` (idempotent, retryable jobs; failed agents leave "Not assessed" rather than failing the whole review).
- **What came out:** after an interview (or a practice) ends, the worker analyses the session: answer verdicts, CV checks, a proposed level per competency and required language, must-have and knock-out checks, a draft score and a report checked by a critic and by the fairness guard. Every quote is found in the transcript or the CV, or dropped and counted. An agent that fails leaves its items marked "Not assessed: analysis failed" instead of failing the whole review. A re-run replaces the earlier review.
- **What went wrong and how it was fixed:** the graph wouldn't build because a node and a state field were both called "report"; the node is now "write_report". Sessions end in four places, one of them the realtime service, which has no job queue, so the five-minute sweep also starts any completed session that has no analysis yet.
- **Verification:** `@ii/ai` integration 52 pass (8 new), worker integration 36 pass (3 new), web unit 74 pass, typecheck and lint clean.

### 2026-11-18 · Spec 03 task 6: the review screens, reports, scores and comparison

- **Asked:** continue spec 03 — build the review screens: answer verdicts, ratings with the "each rating opened before Accept all" gate, the draft report editor, candidate score, comparison grid and the AI summary.
- **Kiro features:** spec-driven execution (task 6 ticked, screen-by-screen mapping in the design); steering `product` (AI suggests, humans decide; score always shown with breakdown; "Not assessed" never counted as zero; comparison agent never names a preferred candidate) and `ui.md` (follows existing card/panel layout, screenshots at 1440 and 390 px); the **UI screenshot hook** fired on every review-screen save.
- **What came out:** after an interview, the interviewer opens the review: answer verdicts with quotes to accept or change, a proposed level per competency with its quotes and the rubric anchor it matched (a different level needs a reason; "Accept all" only once each rating was opened), must-have and knock-out checks, CV consistency, points to clarify, and the draft report to edit. The confirmed score updates as ratings are confirmed, and the report can be approved once every rating is. Hiring managers see only the approved report and confirmed values. The Reports screen lists real reviews, approved interviews move to Completed on the board, the candidates list shows and sorts by the confirmed score, and 2–5 scored candidates can be compared side by side with an AI summary that only describes differences. A practice now ends with its own review.
- **What went wrong and how it was fixed:** the board's live updates come from the session feed, which knows nothing about reports, so an approved interview would have jumped back to "Awaiting review" on the next update; rows already Completed now stay Completed. The CV panel listed every claim, burying the two that mattered; claims that never came up are folded into a count. The dashboard's to-review count added sample reports to real ones; it now counts real interviews only.
- **Verification:** web unit 74, web integration 485 (isolation 310), `@ii/ai` integration including 2 comparison tests, the practice fake E2E ending on the review; screenshots at 1440 and 390 px. Component tests for the review screen are still missing (no component-test setup in the web app yet).

### 2026-11-18 · Spec 03 task 7: evaluation suites for the assessment agents

- **Asked:** continue spec 03 — write evaluation fixtures for the assessment agents: answer verdicts, CV contradiction wording, communication fairness and critic traps.
- **Kiro features:** spec-driven execution (task 7 ticked, threshold values recorded in the spec design); the evaluation harness (`pnpm eval --fixtures`) added the four new suites; the **`evals-on-prompt-change` hook** will run them on every future prompt edit; steering `safety-and-privacy.md` (the communication fairness pairs check that fluency and accent never appear in a reason).
- **What came out:** four evaluation suites with synthetic cases: answer verdicts (including a correct answer in non-native English), CV contradictions that must be worded neutrally, communication fairness pairs (the same content said fluently and with non-native phrasing and fillers must get the same level, and no reason may mention accent, grammar or fluency), and critic traps (an unsupported claim, a hire recommendation, a remark about someone's accent). They run with the other suites in `pnpm eval --fixtures` and on every prompt change.
- **What's still open:** fixtures replay hand-written answers, so they check the harness and the checks around the agents; measuring the real models needs a paid live run, which waits for the owner's go-ahead.
- **Verification:** `pnpm eval --fixtures`: 13 suites pass; evals typecheck and lint clean.

### 2026-11-18 · Spec 03 task 8.1: the review end to end in fake mode

- **Asked:** continue spec 03 task 8.1 — run the full review flow end to end in fake mode: practice interview to its review, and the seeded finished interview through ratings, approval and Completed.
- **Kiro features:** spec-driven execution (task 8.1 ticked); Playwright E2E against the fake provider (`pnpm test:e2e:fake`); steering `product` (every rating opened before "Accept all"; report immutable after approval; the board moves to Completed on approval).
- **What came out:** two browser runs on the fake provider. A practice interview now ends on its practice review, drafted by the worker. The seeded finished interview goes through the full review: one rating changed with a reason, the rest opened and accepted, the report approved, and the interview shown as Completed.
- **What went wrong and how it was fixed:** the board had no way into a review: Awaiting review rows only opened the interview, and Completed rows only said "Done". They now link to the review and to the report. The first test run picked another finished interview, left by an earlier desktop test, whose in-person transcript had no speaker labels; its review correctly said so and offered "Try again". The test now opens the seeded Screening interview by name. One run crashed the browser tab with under 2 GB of memory free; the rerun passed.
- **Verification:** `pnpm test:e2e:fake` 2 pass. The exit-gate run on OpenAI waits for the owner's approval of the paid call.

### 2026-11-18 · Opening suggestions (D33) and the D29 client-secret probe

- **Asked:** "the live panel starts blank — no suggestions until the candidate has answered something." Also: run the paid D29 probe for automatic in-person speaker labels (owner-approved, under a cent).
- **Kiro features:** spec-driven execution (D33 recorded in `tasks.md`); the latency test caught the fallback would have nothing new to show; the D29 probe documented in the spec (the short-lived transcription secret is refused by file transcription, so the manual switch stays); realtime integration test added.
- **What came out:** a live interview now starts with up to three questions from the interview plan (pinned first) before the candidate has said anything, so the introduction isn't a blank panel. It costs nothing (no model call). A session without a plan starts empty as before.
- **D29 probe (paid, under 1 cent, approved):** the desktop app's short-lived transcription secret is refused by the file-transcription endpoint (401), while the server key works and labelled the test clip correctly in 6.9 s. Automatic in-person speaker labels therefore need a server route that does the labelling; the manual "Who's speaking?" switch stays until then.
- **What went wrong and how it was fixed:** the first version filled the opening set from the must-have templates too, which left the fallback nothing new to show after the candidate's first answer (a latency test caught it). The opening set now uses plan questions only.
- **Verification:** realtime integration 22 pass (1 new); typecheck and lint clean.

### 2026-11-18 · "Start" opens the Kivra app, like Zoom and Teams (renamed Chiro on 29 Nov)

- **Asked:** "clicking Start on the interviews board should open the desktop app the way Zoom does, not navigate away."
- **Kiro features:** spec-driven execution (FR-501 cited: the desktop app opens from a `kivra://` link, renamed `chiro://` on 29 Nov); Context7 MCP used to look up Jitsi Meet's deep-link implementation as reference; the deep-link parser and the launch-tab component both have unit tests; desktop Electron E2E covers the foreign-workspace refusal.
- **What came out:** Start on the interviews board and "Start in Kivra" on the interview page open a new tab that asks the browser to open the Kivra desktop app at that interview (`kivra://interview/<id>?workspace=<id>`). The app opens the interview's briefing, switching workspace if needed, whether it was already running or just started; signed out, it waits until sign-in; it never leaves a running session; a link to a workspace the person isn't in shows a message. The tab offers "Open Kivra" again, a Windows download link once one is configured, and the way back. Recording stays in the desktop app.
- **How:** structured after Jitsi Meet's deep-linking page (the most-starred open-source meeting app with this flow): try the app's own link, then show the meeting, a retry button and a download link. Our own code.
- **Verification:** desktop unit 57 pass (link parser tests), desktop Electron E2E 3 pass (a link handed to the running app opens the briefing; a foreign workspace is refused); the launch tab checked in the running web app (new tab, correct link); web typecheck and lint clean. Screenshot `docs/kiro/media/spec-06-open-in-kivra.png`.

### 2026-11-18 · Windows installer (task 26)

- **Asked:** continue spec 06 task 26 — build a Windows installer for the desktop app and wire a GitHub Actions job to publish it.
- **Kiro features:** spec-driven execution (task 26 ticked); steering `architecture.md` (unsigned builds are fine for the hackathon; production needs a certificate); the **pre-commit secret scan hook** checked the new launcher; ADR-028 written for the new `lightningcss` licence finding, extending ADR-014.
- **What came out:** `pnpm --filter @ii/desktop build:win` builds `Kivra-Setup-0.1.0.exe` (per-user, no admin rights, unsigned) with a SHA-256 file and a third-party notices file; installing it registers `kivra://`, so the web's "Open Kivra?" works right after install. A manual GitHub Actions job builds it on Windows and attaches it to a draft release; publishing is the owner's call.
- **What went wrong and how it was fixed:** electron-builder struggles with pnpm workspace links, so the build stages a lean app folder (the bundle needs nothing but Electron and Node). Launching the packaged app registered `kivra://` to the build folder on this machine; that was removed again. The licence gate had started failing on `lightningcss` (MPL-2.0) pulled in through better-auth's `vitest` dependency; ADR-028 allows it by name.
- **Verification:** installer built locally (122 MB); the packaged app starts as Kivra 0.1.0; `pnpm licenses:check` passes (191 packages). Not done: the clean-Windows-user install check and publishing.

### 2026-11-18 · Spec 03 task 3.3: the question-bank screen

- **Asked:** continue spec 03 task 3.3 — build the question-bank screen in Settings so the team can store expected answers and key points.
- **Kiro features:** spec-driven execution (task 3.3 ticked); steering `ui.md` (the screen follows Moodle's question bank pattern: a plain list, edited in place) and `architecture.md` (the bank is one knowledge-base document, so the analysis reads it without changes); the **UI screenshot hook** fired on the new screen; the isolation suite gained the four new routes.
- **What came out:** Settings → "Question bank". The team writes the questions it asks and, for each, what a good answer includes (up to six key points). Every member can read it; owners (and recruiters, when the owner allows it) add, edit and delete. After an interview, a question that matches one in the bank is judged against these key points. Changing only the wording keeps the key-point version; changing the points saves a new version.
- **How:** the bank is one knowledge-base document with one entry per question, so the analysis that already reads question-bank documents picks it up without changes. The screen follows Moodle's question bank: a plain list with each question's expected answer, edited in place.
- **What went wrong and how it was fixed:** the routes first required "can see roles", which interviewers don't have; they now match the existing key-point route (any member reads, editors are checked in the service). The running dev server served an old copy of the database module after the change and had to be restarted. The first screenshots showed the key-point label overlapping its first field; fixed.
- **Verification:** `test/question-bank.int.test.ts` 6 pass; the isolation suite passes with the four new route entries; web typecheck and lint clean. Screenshots `docs/kiro/media/spec-03-question-bank.png`, `-add.png`, `-phone.png`.

### 2026-11-18 · Spec 03 task 6.6: component tests for the review screen

- **Asked:** continue spec 03 task 6.6 — the review screen had no component tests; set up jsdom component testing in the web app and cover the review states and rules.
- **Kiro features:** spec-driven execution (task 6.6 ticked); Context7 MCP checked the Next.js + Vitest + jsdom setup from Next.js's own example; `coding-standards.md` (the review rules as tests: every rating opened before "Accept all", a changed rating needs a reason, Approve blocked until all ratings confirmed, the hiring manager never sees the draft score); axe accessibility check on the review.
- **What came out:** the web app can now test components in a simulated browser. Fifteen tests cover the review screen: the waiting, failed and not-started states; the confirmation before a re-run throws away a review; every rating must be opened before "Accept all"; a changed rating needs a reason; Approve waits until every rating is confirmed; a report changed by someone else reloads; the score breakdown (points, weights, coverage against the threshold, the draft score kept apart, "Insufficient evidence", knock-out flags); and the hiring manager's view, which never shows the draft score or any control. An accessibility check runs on the review.
- **How:** the same setup as Next.js's own Vitest example (jsdom with Testing Library), switched on per test file so the existing server tests keep running in Node.
- **Verification:** `pnpm --filter @ii/web test` 89 pass (15 new); typecheck, lint and the licence gate pass.

### 2026-11-18 · Live evaluation run (owner-approved)

- **Asked:** "run the evals against the real models and tell me the results." (Owner-approved paid run, $<0.02.)
- **Kiro features:** spec-driven execution (eval baselines in `evals/`); the evaluation harness (`pnpm eval --live --budget 0.5`); steering `ai-sdk.md` (the right tier for the live classifier); the **`evals-on-prompt-change` hook** will keep these baselines current on future prompt edits.
- **What came out:** every evaluation suite ran once against the real models (`pnpm eval --live --budget 0.5`). Passing on the real models: the safety classifier, rubric drafter, CV parser, coverage analyst, answer guide, practice candidate, answer evaluator, CV consistency and the communication fairness pairs (same level for fluent and non-native phrasing, no reason about how someone speaks). The live report now ends with what each suite cost.
- **What went wrong and how it was fixed:** the copilot suggestion suite produced nothing at first. The eval called the live classifier and the suggestion stream on the provider's default tier, where the classifier took 2.7 to 3.8 s against its 1.5 s limit, so every suggestion failed closed. Production uses the priority tier (1.0 to 1.2 s); the eval now does too. Its "dropped lines" metric only applies to recorded output and is skipped live. The critic flagged correct quotes as mismatched; see the exit-gate entry below.
- **Still below threshold on the real models:** suggestion types (0.5 against 0.75: the model asks a follow-up where the case expects "verify a CV claim"), the question writer's target recall (0.67 against 0.8, on the cases with no must-haves and with a hostile CV) and one claims case (a clash whose quote isn't in the transcript). These are prompt-quality items, left for a later pass; no baseline was updated.
- **Spend:** not measured for the first full run (the per-suite cost line was added after it); all suites use the small model, and the reruns cost under $0.02.

### 2026-11-18 · Spec 03 exit gate on OpenAI (owner-approved)

- **Asked:** "run the spec 03 exit gate on the real provider." (Owner-approved, $0.04.)
- **Kiro features:** spec-driven execution (the exit-gate run exactly as spec 03 defines it); steering `safety-and-privacy.md` (the critic checks every claim before anyone sees the report; the score is code, not the model); the usage ledger measured the run's cost; the critic failure was diagnosed from the run's own output.
- **What came out:** the worker, on the real provider, re-analysed the seeded finished Screening interview: answer review, ratings, policy checks, CV consistency, draft score and report, 11 model calls, all successful, $0.04. The seed's transcript is a backend interview filed under a Data Analyst role, and the analysis said so plainly: the three competencies proposed as "Not assessed", the score "Insufficient evidence", and two answers "Not applicable" to the role.
- **What went wrong and how it was fixed:** the critic, which checks the report before anyone sees it, was given the findings without any of the quotes behind them, so it flagged every correctly quoted line as a quote mismatch and the report opened as "Needs review". The findings now carry the located quotes; on the re-run the critic passed the report with no issues. The code still dropped six quotes the models hadn't copied exactly, as designed.
- **For the owner:** the policy check marked the must-haves SQL and Python as met from the CV's skill list alone, though neither came up in the interview. The prompt allows the CV as evidence and the requirements don't say otherwise; whether a CV line should be enough is a product decision.
- **Verification:** assessment integration tests 10 pass, ai unit tests 262 pass, critic suite passes live and on fixtures. Screenshot `docs/kiro/media/spec-03-exit-gate-openai.png`.

### 2026-11-18 · Spec 06 task 30: latency against the real providers (owner-approved, stopped at the 4 s rule)

- **Asked:** "measure the live copilot's latency end to end against the real providers, and stop if the 4 s budget can't be met." (Owner-approved, $0.15.)
- **Kiro features:** spec-driven execution (task 30's own "stop if over budget" rule followed); the latency run is a repeatable script replaying the delays measured in the capture spike; the usage ledger measured the spend; the tier fix (D34) was verified against the provider's error.
- **What came out:** a repeatable latency run. Desktop: 20 spoken answers streamed in real time into the provider's live transcription, exactly as the desktop app does, with the finals sent into the real realtime service (real suggestions, safety classifier, coverage and claims). Practice: 20 questions to the simulated candidate with real speech.
- **Results, desktop (two runs):** end of speech to final transcript p50 1.21 s / 1.26 s, p90 1.34 s / 1.40 s. End of speech to the first suggestion list p50 3.83 s / 4.42 s, **p90 4.65 s / 5.13 s**. Per step (second run, own call time): suggestion stream p50 2.08 s, p90 2.95 s; live classifier p50 1.22 s, p90 1.46 s (limit 1.5 s; 5 of about 38 checks timed out and failed closed); coverage p50 0.93 s, p90 1.36 s; claims p50 1.70 s when it finished, but 22 of about 31 claims calls hit their 2 s limit. Fallback list on 1 of 19 and 1 of 17 turns; 1 to 3 turns got no list within 10 s; in 2 turns a pause inside the answer ended the turn early.
- **Results, practice:** question to the candidate's text p50 0.91 s, p90 1.08 s; to the first audio p50 2.02 s, p90 2.30 s (a spoken question adds the transcription time above). No scripted fallbacks.
- **What went wrong and how it was fixed:** in the first try, every coverage update failed: live calls ask for no reasoning, which the small model refuses (400). Coverage, summaries and term explanations now run on the fast tier like the rest of the live path, and the OpenAI adapter sends a model's lowest accepted effort when it refuses "none" (D34).
- **Stopped:** the p90 is over 4 s, so per the task the tuning (tiers, turn gap, fallback timing, classifier and claims limits) waits for the owner's decision.
- **Spend:** $0.15 measured for the model and speech calls of both runs and the dry run (usage table, plus 2.6 minutes of synthesised answers), and about 10 minutes of live transcription, which the usage table doesn't record.

### 2026-11-18 · Report PDF in Kivra's design (D16)

- **Asked:** "can the approved report export as a PDF that follows our own report template?"
- **Kiro features:** spec-driven execution (D16 decision recorded: the PDF follows the owner's template, the recommendation is the interviewer's own text, never AI); Context7 MCP used to look up `@react-pdf/renderer`'s layout model; steering `ui.md` (the PDF uses the Geist font and Chiro's theme colours); ADR for D16 written.
- **What came out:** an approved interview report downloads as a PDF ("Download PDF" on the review), following the owner's own report template section by section: title, candidate, job role and date; overview; assessment summary; strengths; areas of improvement; a scoring table out of 10 with a comment per area; and the final verdict with the overall score out of 10 and a recommendation. The recommendation is a new "Your recommendation" field in the report editor: written by the interviewer, never by the AI. Hiring managers can download approved reports too; drafts never export.
- **How:** `@react-pdf/renderer`, the most-starred React PDF library, rendering on the server with the app's font (Geist), the ribbon mark, the aurora strip and the theme colours.
- **What went wrong and how it was fixed:** the page footer didn't print until each part was positioned on its own; react-pdf's page-number feature prints nothing in a server render, so page numbers are left out. A report with no round name got a title with a leading space; fixed with a test.
- **Verification:** web unit tests 92 pass (3 new), the assessments and isolation integration suites 335 pass, licence gate passes, typecheck and lint clean; downloaded from the running app for the seeded interview analysed on OpenAI. Screenshots `docs/kiro/media/spec-03-report-pdf.png`, `-p2.png`.

### 2026-11-18 · The AI writes the whole report; the app shows it like the PDF (D17)

- **Asked:** "can the AI write the overview and the verdict too, so the interviewer doesn't have to type the report?"
- **Kiro features:** spec-driven execution (D17 decision recorded; the report writer's prompt version 2 adds the overview and verdict sections); steering `safety-and-privacy.md` (the critic still flags hire/reject wording, rankings and protected traits; the safety filter covers the verdict); the critic fixture suite updated for the new sections; `evals-on-prompt-change` hook fired on the new prompt version.
- **What came out:** at the owner's request, the report writer now also writes the overview and the final verdict, so the report and its PDF need no typing from the interviewer. The verdict states the level the evidence supports, judged against the role's own level, and what to strengthen; when the evidence is thin it says so and names what a next interview should cover. The interviewer still confirms the ratings and approves. In the app, the report is now the same document as the PDF: the Kivra header, the six numbered sections, the score table and the verdict card, with "Download PDF" once approved; nobody edits its text.
- **Guard rails kept:** the critic flags hire or reject wording, rankings and protected traits, and every sentence, including the verdict, goes through the safety filter.
- **What went wrong and how it was fixed:** the critic first flagged every level verdict as unsupported because the findings never said what level the role was. The findings now carry the role's level, and both prompts share one rule for mapping ratings to a level. The live check also caught the critic's output schema rejecting the new sections.
- **Verification:** the critic suite passes live (6 cases, about $0.07 over the reruns), all fixture suites pass; the seeded interview re-analysed on OpenAI (about $0.05) wrote an overview and a verdict ("evidence is insufficient for the junior Data Analyst level…") that the critic passed; tests pass (web unit 95, integration 335, ai 8). Screenshots `docs/kiro/media/spec-03-report-approved.png`, `-draft.png`, `-phone.png`, `-pdf.png`.

### 2026-11-19 · A must-have is met only by the interview (spec 03 D18)

- **Asked:** "you said a must-have could be marked met from a CV line alone — is that right?"
- **Kiro features:** spec-driven execution (D18 decision recorded); steering `safety-and-privacy.md` (evidence must be from the interview, not from the AI guessing from the CV alone); the rule is in code after quotes are located, so a model can't override it; two unit tests pin the boundary.
- **What came out:** the open question from the spec 03 exit gate is decided. A must-have or knock-out counts as met only when the candidate's own words in the interview show it; a CV line alone keeps its quote but stays "unknown", and the review says "In the CV only; not shown in the interview". The rule is in code after the quotes are located, so the model's answer can't override it; the policy prompt's version 2 says the same.
- **Verification:** two new unit tests for the rule; the assessment integration suite passes (10).

### 2026-11-19 · Live suggestions inside the 4 s budget (spec 06 D35, task 30)

- **Asked:** "fix the latency so the p90 is inside 4 s." (Owner-approved continuation of the stopped task 30, $0.15.)
- **Kiro features:** spec-driven execution (task 30 closed, D35 recorded); five measured changes each justified by the drop-reason log added to the copilot's turn log (codes only); `coding-standards.md` (prompt version 2 for the new stable-prefix layout); the **`evals-on-prompt-change` hook** ran the fixture suites after each prompt change; the live classifier's new eval suite added.
- **What came out:** the latency run that stopped on 18 Nov now passes: from the end of the candidate's speech to the first suggestion list, p50 3.73 s and p90 3.86 s (budget 4 s), and every turn got a list. Five changes, each measured with a paid run: the live safety check returns verdicts without a reason (about 15 output tokens per item instead of 50; p50 1.22 s → about 0.95 s) and gets 2 s instead of 1.5 s; the suggestion prompt's version 2 puts what changes every turn last, so the provider can reuse the cached start, and asks for shorter key points; claims get 4 s (most had timed out at 2 s); a turn stays open while the candidate is still talking (2 to 5 answers per run had been cut in the middle); and the fallback re-offers plan questions that are still open, so a slow turn always gets the plan's questions at 2.5 s.
- **What went wrong and how it was fixed:** after the first three changes the p90 was still 4.8 s, and 2 to 4 turns per run got no list at all. Counting drop reasons in the copilot's turn log (codes only, new) showed the fallback had nothing left to show on most turns: the latency script's interview had no plan, and once every must-have question had been shown, there was nothing new. Real interviews have a plan (spec 05 writes one when an interview is scheduled), so the script now seeds one, and the fallback re-offers open plan questions. A practice test and an opening-suggestions test were flaky (a row checked before it was written; rows inserted together sorted by their random IDs); both fixed.
- **Verification:** realtime unit 19 and integration 22 (twice); ai 265; the live classifier's new eval suite passes on fixtures and live (22 cases, accuracy 1); the suggestion suite's live score is unchanged from version 1 (type recall 0.5, the known gap).
- **Spend:** about $0.15 in model calls over the five desktop runs and the live evals, plus about 25 minutes of live transcription.

### 2026-11-19 · CVs that can't be read as text: quality check and OCR (spec 04 task 14, ADR-024)

- **Asked:** continue spec 04 task 14 — when a CV has no text layer (a scan, a photo or a design-tool export), fall back to OCR through the AI gateway.
- **Kiro features:** spec-driven execution (task 14 ticked, ADR-024 written); steering `architecture.md` (every model call through the AI gateway; budget-capped run; OCR text treated the same as extracted text: facts keep their source spans); `coding-standards.md` (CV text is untrusted data; the instruction-injection page is in the test set); a new `cv.ocr` eval suite; the **`evals-on-prompt-change` hook** will run it on future OCR prompt edits.
- **What came out:** every CV upload now goes through a quality check in code after text extraction. A PDF with no text layer (a scan or a phone photo) or with unusable text (a font without a character map, or a design-tool export whose words come out one per line in the wrong order) is rendered page by page and read by a vision model through the AI gateway, inside a short run with its own $0.10 budget, the workspace's spend limits and the usage ledger. The CV panel says "Text read with OCR" and asks to check names and dates, and each failure has its own message (over the AI limit, unreadable pages, and so on). Without AI configured, nothing changes.
- **How:** page rendering follows unpdf's own `renderPageAsImage` with `@napi-rs/canvas` (MIT), in a worker thread with a time limit like text extraction; the page goes to the model as an image item. The prompt treats the page as data; the output is a schema, cleaned, and checked again.
- **Test set:** seven formats built in code (single column, two columns, design-tool export, garbled text layer, scanned, photographed, DOCX) plus a page that tells the model to "ignore all previous instructions". Before: single-column, two-column and DOCX read 8 of 8 facts; the design-tool export 3 of 8; the garbled file 0; scans and photos failed. After, on the real vision model: 8 of 8 for every format, and the instruction page transcribed as text.
- **Verification:** worker unit 26 (18 new) and integration (3 new, through the running worker: a scan read with OCR and its ledger row, the instruction page stored as text, no call when over the limit); web unit 95 and the candidate and document integration suites (25); new eval suite `cv.ocr` passes on fixtures and live ($0.018); licence gate passes.

### 2026-11-19 · Interview prep agents on the real model (spec 05 task 12.4, owner-approved)

- **Asked:** "run the prep agents against the real model and check the eval thresholds." (Owner-approved, $0.04.)
- **Kiro features:** spec-driven execution (task 12.4 ticked; each agent's pass/fail recorded with time and cost); the evaluation harness (`pnpm eval --live`); the question writer's prompt version 2 written after the threshold miss and re-measured; `evals-on-prompt-change` hook fired on the new prompt version.
- **What came out:** one live run per interview-prep agent, with time and cost. The coverage analyst (5 cases, 41 s, $0.013) and the answer guide (4 cases, 25 s, $0.001) pass every threshold. The question writer missed one: asked for two questions on a role with no must-have gap, it asked again about requirements the CV already covers well instead of the nice-to-have the CV says nothing about.
- **Fix:** the question writer's prompt version 2 asks about any requirement with no evidence before partial coverage. Live rerun: every threshold passes, target recall 0.67 → 1.0 (6 cases, 49 s, $0.027).
- **Verification:** ai unit 265 and the interview-prep integration suite (19) pass; fixtures baseline updated.

### 2026-11-19 · Screen-share check on Windows 11 (spec 06 task 31.5)

- **Asked:** continue spec 06 task 31.5 — verify the window-protection self-check on a real Windows 11 desktop with a real screen share.
- **Kiro features:** spec-driven execution (task 31.5 ticked, screenshots in `docs/kiro/media/`); the test is on-request (Windows only, real screen capture); steering `safety-and-privacy.md` (only the window's own area is captured, never the rest of the screen); evidence screenshots committed.
- **What came out:** the check the owner was going to do by hand is now a test that runs on request on a real Windows desktop. A plain "call" page in Microsoft Edge shares the entire screen, the way browser meeting apps do, with the Kivra window in front of it. In the window's area, the shared picture shows only the call page behind it (99.9 % of the pixels). With protection switched off for a moment, the same capture shows Kivra, so the test can see windows at all.
- **Privacy:** only the window's area is saved, never the rest of the screen.
- **Evidence:** `docs/kiro/media/spec-06-share-window.png` (what the interviewer sees), `spec-06-share-seen-protected.png` (what the call sees), `spec-06-share-seen-unprotected.png` (the control).

### 2026-11-19 · In-person speaker labels: the provider says no, the interviewer's switch stays (spec 06 D36)

- **Asked:** run the paid D36 probe for automatic in-person speaker labels via the diarizing realtime model. (Owner-approved, under a cent — the session was refused immediately.)
- **Kiro features:** spec-driven execution (D36 decision recorded: automatic labels are out; the manual speaker switch built in task 12 is the documented path); steering `safety-and-privacy.md` (every other route would put the API key in the app or route audio through our servers, both forbidden).
- **What came out:** the paid probe for automatic in-person speaker labels ran (a realtime transcription session on the diarizing model, through the desktop's short-lived secret, with the synthetic two-person room). The provider refused it: this organisation has no access to that model in realtime sessions. The earlier probe had shown the short-lived secret can't call file transcription either. Every other route sends audio through our servers or puts the API key in the app, which the spec forbids, so automatic labels are out for now.
- **What the app does instead (already built):** in person, the interviewer marks who's speaking with two buttons or the I and C keys, new lines get that label, and any line can be fixed with one click. The per-line fix now also works in video calls, for a second remote person such as a co-interviewer.
- **Spend:** under a cent (the session was refused before any audio was billed).

### 2026-11-19 · Interviews in other languages (ADR-029)

- **Asked:** "can the AI use a different language for a role — like Arabic or Spanish?"
- **Kiro features:** spec-driven execution (FR-609 cited: language proficiency assessed only when the role requires it; ADR-029 written); steering `ai-sdk.md` (one fixed instruction appended to each prompt's input, so the prompt template and cached prefix don't change); the evaluation harness ran `--language` on the question writer, answer guide and answer evaluator on the real models ($0.10); the safety-filter eval checked blocked and allowed questions in Spanish, French, Arabic and German ($0.005).
- **What came out:** a role now has an interview language (English, Arabic, Spanish, French, German, Portuguese, Italian or Dutch). For that role, everything the AI writes for people follows it: the interview plan's questions and "what a good answer includes", live suggestions, the practice candidate's spoken answers, answer verdicts, ratings and the report. Quotes stay exactly as the candidate said them. The app's screens stay in English; Arabic text reads right to left in the app and in the report PDF.
- **How:** one fixed instruction added after each prompt's input for non-English roles, so the prompt templates, their evals and the cached prefix don't change.
- **What went wrong and how it was fixed:** the first Arabic PDF used Noto Sans Arabic. Letters joined, but the PDF engine dropped some dots, cut off the first letter of a line, and overlapped a sentence that mixed Arabic and English. Laying Arabic paragraphs out right to left fixed the order and alignment, and IBM Plex Sans Arabic fixed the dots (`docs/kiro/media/adr-029-arabic-report-pdf.jpg`).
- **Verification:** the eval runner gained `--language`. On the real models, the question writer, the answer guide and the answer evaluator wrote Spanish and Arabic and passed every threshold (about $0.10). Both safety checks blocked every protected question in Spanish, French, Arabic and German and allowed the job-related ones ($0.005). Unit tests for the language line, the localised fallback question and the Arabic PDF; the role API stores the language and refuses unknown codes.

### 2026-11-19 to 25 · Engineering review by role, and the fixes it led to

- **Asked:** "do a full engineering review of the repository before we go further."
- **Kiro features:** ten focused review sub-agents (architecture, backend, frontend, AI, security, QA, DevOps, performance, product and UX, adversarial) each given the whole repository and a role-specific lens; each reported findings with file and line evidence; an adversarial pass independently verified findings and found one more; the GitHub MCP server provided CI history to the security reviewer; the `semantic_reviewer` sub-agent assessed the diff for the most critical bugs.
- **What happened:** ten review roles (architecture, backend, frontend, AI, security, QA, DevOps, performance, product and UX, and an adversarial reviewer who checked everyone else's findings against the code) read the whole repository and reported about 100 findings with file and line evidence. The adversarial pass confirmed most of the serious ones, downgraded a few and found one more.
- **Fixed:**
  - A dropped idle database connection crashed the web, worker and realtime processes.
  - Non-Latin text broke the copilot's duplicate and contradiction checks, so Arabic interviews lost almost every suggestion.
  - Transcription was fixed to English.
  - An Arabic candidate name made the PDF download fail.
  - Live sessions now survive web-app and database blips, a silent stretch no longer ends an interview, a restart can't reset the session budget, and runs left by a crash are closed (D37).
  - The last words before End are kept.
  - The desktop app follows a session that ends on its own and refuses a workspace switch mid-interview.
  - Approved reviews are frozen.
  - The installed desktop app signed in at a domain we don't own; servers are now set at build time (D38).
- **Correction to the 19 Nov latency entry:** the 3.86 s p90 counts the first list of any kind. Half the turns showed plan questions first, at the fallback time, and the model's own suggestions arrived later, more so late in the interview, because the "already shown" list in the prompt keeps growing. Capping that list is still open.
- **Still open, with reasons:**
  - The classifier prompt's sentence about the blocklist isn't true outside English. It needs new prompt versions and a paid eval run.
  - Hiring managers see the AI's verdicts after approval (a product decision).
  - Production deployment, backups, the CI production build, and the sample-data dashboard and "Ask Copilot" screens.

### 2026-11-26 · The app's screens in five languages

- **Done outside Kiro:** the whole job — wiring next-intl, the language cookie, the Arabic right-to-left layout with IBM Plex Sans Arabic beside Geist, the 1,275 strings per language, the key-check script and the overflow sweep. Nothing here counts as Kiro evidence, and the submission write-up must not claim it as such.
- **What changed:** the web app's screens (dashboard, interviews, practice room, review and report, candidates, roles, rubric, policy, settings, sign-in and invitations) read their words from `apps/web/messages/{en,es,fr,ar,de}.json` through next-intl. The language is a cookie set from the account menu, falling back to the browser's language, then English; URLs don't change. Arabic lays the app out right to left. The marketing site stays English.
- **Details:** dates and "Today/Tomorrow" follow the UI language; default stage and round names translate until someone renames them; the live panels shared with the desktop app take their words from a provider, so the desktop app stays English. A key missing in a translation shows the English text.
- **Checks:** every message formats in all five locales (a script runs each through the ICU formatter); screenshots of the dashboard in Arabic and the interviews page in Spanish. Translations were written by hand, no paid calls.
- **Not translated:** AI-written content (it follows the interview language, ADR-029), workspace data, audit-log descriptions and API error messages.

### 2026-11-29 · Deploy package, AI scores, and a generated-voice test of the whole interview

- **Asked:** "put together what we need to deploy on the VPS, decide when the AI's ratings count, and test the whole interview journey with a generated voice."
- **Kiro features:** spec-driven execution (ADR-030 written: the AI's ratings count as the score straight away; a person can change any rating with a reason and still approve); the voice journey is a Playwright E2E test on the real providers (paid, about $0.60); steering `architecture.md` (Docker Desktop, Cloudflare Tunnel, one app image for web/realtime/worker); the fixes it found each have a regression test.
- **Deploy package (VPS):** one app image for the web app, realtime service and worker (`infra/docker/Dockerfile`); `infra/docker/compose.prod.yml` with PostgreSQL, SeaweedFS and Caddy (automatic HTTPS, `/ws` to the realtime service, `files.<domain>` for signed uploads); a one-shot `init` service that sets the database role passwords, migrates and optionally seeds the demo and judge account; `infra/deploy/setup.sh` (random secrets), `backup.sh`, and the guide in `docs/deploy/vps.md`. The image's install and web build passed locally; saving it failed because this machine's disk filled, so the full production start is to be checked on the server.
- **ADR-030:** the AI's ratings count as the score straight away; people can change any rating (with a reason) and still approve the report.
- **Voice journey (paid, about $0.60):** `apps/desktop/test/e2e/voice-journey.spec.ts` plays a generated, mixed English/Spanish/Arabic interview into the real desktop app (Chromium's fake microphone, and in development a WAV for the call's audio), through real transcription, the live copilot, the worker's analysis, approval and the PDF. In person and video call both pass.
- **Bugs it found, fixed:** suggestions stayed in the earlier language after a switch (now the last turn decides); repeated gap questions for the same requirement; the desktop's source chips named only must-haves; the report safety check refused a whole analysis when the model skipped one verdict (now batches of 20 and one more try, still fail closed); a missing local migration; four garbled English strings. UX: the live rooms fit the window with new questions scrolled into view, "Mark asked", the dashboard schedule jumps to the next day with interviews, the report renders without waiting for scroll.

### 2026-11-29 · Real recordings: the final transcript, guided answers, English suggestions for Arabic

- **Done outside Kiro:** the whole entry — testing with real interview recordings and browser checks (playing them through the app, observing the transcript, suggestions, analysis, score, approval and PDF), and the fixes the runs led to (ADR-032 final transcript, ADR-033 guided answers, D37, and all quality fixes). Nothing here counts as Kiro evidence, and the submission write-up must not claim it as such.
- **Recordings (paid, owner-requested):** `apps/desktop/test/e2e/recording-journey.spec.ts` plays real interview recordings in person through the desktop app, with no key presses. One Creative Commons HR clip (5 min) and the owner's own Arabic technical interview (18 min, Egyptian Arabic with English terms) passed end to end: transcript, suggestions, analysis, score, approval, PDF. Recordings are never committed.
- **What the Arabic run showed:** the live transcript was poor. Short fillers came out in Vietnamese, Japanese or Hindi, English terms were garbled, there was no punctuation, and many lines had no speaker. Suggestions came out in Arabic, and one "to clarify" card compared a sentence with itself.
- **ADR-032, the final transcript:**
  - After the interview, the worker transcribes the recording again: `gpt-transcribe`, in pieces of 20 to 45 s cut at pauses.
  - In person, an agent marks the speaker changes. Only its cut points are used, so the words stay exactly as transcribed.
  - Model probe on 2 minutes: `gpt-transcribe` was word for word; `gpt-4o-transcribe` lost punctuation; the diarize model wrote the English terms in Arabic letters.
  - Result on the Arabic interview: word for word, English terms kept, interviewer and candidate turns right, the interviewer's hints and explanations labelled as theirs. About $0.19.
  - Two problems found and fixed on the way: pieces were translated into English when English was listed first, and one near-silent piece came back as the keyword list.
- **ADR-033, guided answers:**
  - The transcript is grouped into question exchanges, and answers are judged with the interviewer's help in view.
  - On the Arabic interview, the answers given unaided (BDD, Cypress tabs, flaky tests) were correct with no guidance. Where the interviewer named getByRole and getByText, supplied the overlapping-element cause, or suggested parallel execution, the answer was marked "Guided" and capped at partially correct.
- **D37:** live suggestions and the analysis are in English when the interview is Arabic.
- **Live transcription:** hints for the languages and the role's tool names, plus far-field noise reduction in person.
- **Also:**
  - CVs are analysed as soon as the candidate is tied to a job.
  - Text fields share one custom focus style.
  - Scroll stays inside cards.
  - A regex with stray control characters would have sent no keywords; caught by lint.
- **Checks:** AI suite 282 passing (new: transcript-final helpers, exchange pairing), typechecks for every package, migrations 0018–0020 applied locally.

### 2026-11-29 · Pipeline board, simpler roles, a real Ask Copilot, reports without the approval gate

- **Asked:** "add a Kanban board to the candidates page, simplify the role creation form, make Ask Copilot work for real, and show reports before they're approved."
- **Kiro features:** spec-driven execution (D38 decision: "board" tab; D39: reports visible before approval; ADR-034: Ask Copilot tools); steering `product` (AI suggests, humans decide; Ask Copilot proposes stage moves as a confirm card, never performs them silently) and `ui.md` (drag-and-drop accessible with keyboard); Context7 MCP checked dnd-kit's keyboard-navigation API; research logged in `docs/architecture/research-2026-11-29.md`.
- **Board (D38):** the candidates page switches between List and Board. Cards drag between stage columns with dnd-kit (mouse, touch and keyboard). Moves show at once and are undone if the server refuses. Checked in the browser: a drag from Applied to Screening was still there after a reload.
- **Roles (D38):** the form asks for the title, job description and language; everything else is under "More details". A role created with a description starts its AI scorecard draft at once.
- **Ask Copilot (ADR-034):** read-only tools bound to the asker's visibility, no ranking, stage moves proposed and confirmed in the chat. Live checks on the demo data:
  - "React and TypeScript on their CV" found the right two candidates;
  - "who is best" was answered with evidence side by side, no pick;
  - "move Maya to offer" came back as a confirm card.
  - A first version declined to propose the move; the prompt now requires the action.
  - $0.002–0.007 per question.
- **D39:** reports are visible and downloadable before approval, marked "AI report · not reviewed yet".
- **Research:** `docs/architecture/research-2026-11-29.md` covers transcription and diarization options, the Kanban library, scroll containment, and external sourcing (no LinkedIn scraping; a consented, partner-based plan).
- **Tests:** web unit 98, AI 285, all passing. Two review-screen tests and the audit allow-list were stale after earlier changes (ADR-030, ADR-032) and were brought up to date.

### 2026-11-29 · Fewer tokens, cleaner live transcript, simulated candidates' CVs, every screen in the chosen language

- **Asked:** "reduce the AI spend on the analysis and the final transcript, and tidy up what the recording runs found."
- **Kiro features:** spec-driven execution (ADR-035 written: prompt caching fixed, tier optimisations); steering `ai-sdk.md` (explicit cache points after the stable prefix; gpt-5.6+ only, because gpt-5-nano rejected them); the usage ledger measured before and after for the Arabic interview (analysis $0.195 → $0.107); the **`evals-on-prompt-change` hook** ran fixture suites after the final-transcript and exchange-pairing prompts changed; the UI key-check unit test was added to catch missing or untranslated keys.
- **ADR-035, token use:**
  - Prompt caching fixed. OpenAI's default cache point sits at a prompt's changing end, so nothing was reused; explicit points after the stable part now serve 99% of repeat input from cache. They're sent to gpt-5.6+ only, because gpt-5-nano rejected them (this broke the safety check until fixed).
  - One call for all competencies.
  - Cheaper tier for the report checker, the communication rating and the speaker split.
  - Candidate-only text for the CV and policy checks.
  - Flex tier for worker jobs.
  - Owner's Arabic interview: analysis $0.195 to $0.107, final transcript $0.194 to $0.148, speaker labels 99% unchanged, verdicts consistent.
- **Quality fixes found by the recording runs:**
  - The final transcript reserved a flat $3 and was refused by the daily limit on busy days; it now reserves by length.
  - Quotes now match through punctuation (dropped quotes on the Arabic run went from 4 to 0).
  - Exchanges that start on a candidate line get their question.
- **Live transcript:** one label per line, "You" or "Candidate"; clicking the label switches the speaker.
- **Practice:**
  - "Make the candidate harder (optional)" replaces "Weak spots to include".
  - Simulated candidates have a full one-page CV (prompt v2), shown with "View CV" in the owner's template layout and marked as not a real person.
- **Languages:**
  - The interviews board showed raw keys after the Kanban's messages replaced it; restored.
  - A key check (now a unit test) finds unused, missing and untranslated keys.
  - Hard-coded English translated: tab titles, sign-in page, labels.
  - API errors follow the UI language (49 codes).
  - An overflow sweep over 10 pages × 5 languages × desktop and phone found one issue (wrapping fixed).
- **D40:** no desktop download link in the app; the installer is shared from GitHub by the owner.

### 2026-11-29 · Kiviro becomes Chiro: a pixel bat, a ghost guide and light Kiroween touches

- **Done outside Kiro:** the whole job. The name choice (Chiro, from Chiroptera — bats find their way by listening, like the copilot), the design of the 19×10 pixel-bat logo in pumpkin-to-violet with its three wing frames, the ghost guide and the copy, and the implementation of the rename and the Kiroween touches across the codebase (commits `66eaee7` … `d70b718`): the `chiro://` link scheme, the desktop user agent, `CHIRO_*` env names, the locale cookie, deploy paths, the flapping-bat loaders, the bat flock on the landing page, the "Stitched together, brought to life" section, the bats on approval and the echo ping on new questions. Nothing here counts as Kiro evidence, and the submission write-up must not claim it as such.
- **What came out:** the product is now **Chiro**. The rename covers everything, visible text and internal names alike: the `chiro://` desktop link scheme, the desktop user agent, `CHIRO_*` env names, the locale cookie and deploy paths. An installer built before the rename still opens `kiviro://` links, so it must be rebuilt. The logo is an original 19×10 pixel bat in pumpkin-to-violet (`PixelBat` in `@ii/ui`), drawn in three wing frames so the same mark is also the loader. Icons for the web and desktop app were rendered from it. Light touches only, no dark mode: flapping-bat loaders, a floating pixel ghost for empty lists and lost pages, playful copy that still says what to do (all 5 languages), the bat flock on the hero, a "Built with Kiro for Kiroween 2026" badge, the Frankenstein "stitched together" section, a few bats flying off when a report is approved, and the echo ping on the copilot icon; the aurora palette nudged toward pumpkin and violet.
- **Checks (run after the fact):** typecheck and lint clean; web and UI tests pass (three timing-sensitive web tests fail only under a full parallel run and pass alone).

### 2026-11-29 · In-person AI speaker labels (ADR-031) and CV analysis on application

- **Asked:** "the provider probe failed for automatic in-person labels — can we use an AI speaker-split model instead after the fact? Also, CVs should be analysed as soon as the candidate is tied to a job, not on demand."
- **Kiro features:** spec-driven execution (ADR-031 recorded: the realtime service sends every in-person turn to a `copilot.speaker` prompt that returns the split points; the interviewer's I/C/Auto override always wins); steering `safety-and-privacy.md` (speaker labels come from text content and the interviewer's signal, never voice biometrics — only cut points are used from the model, never speaker identities); the `tests-on-save` hook ran the realtime suite after each change.
- **What came out:** in an in-person interview, the AI now proposes who is speaking for each new line (a new `copilot.speaker` agent, run after each turn's transcript is complete), and the interviewer can override with I, C or Auto. The CV analysis starts automatically once a candidate is tied to a job role (or when the CV is parsed if the application already exists), so the "Analyse CV" manual step is gone. Cards and forms no longer chain overflow to the page.
- **What went wrong and how it was fixed:** the recording-journey test was routing all Arabic recordings as screening interviews; they now run as technical interviews, which is what the content is.
- **Verification:** realtime integration 20 pass; `pnpm lint`, `pnpm typecheck`, `pnpm test` clean.

### 2026-11-30 · Judge accounts, a sign-up gate, a faster live transcript and final desktop fixes

- **Asked:** "set up the app for the judges: one account per judge, sign-up closed to the public, finished demo reports in every workspace"; then make the live transcript keep up with the speaker, and fix what an end-to-end video-call run turned up.
- **Done outside Kiro:** everything in this entry: the changes below, the end-to-end runs with real and generated interview audio, and the fixes those runs led to.
- **What came out:**
  - `SIGNUPS=closed` closes new sign-ups with a "By invitation" message and still lets the judge accounts in; production defaults to closed (commit cd94c6e). Production refuses to seed without its own `DEMO_PASSWORD` (61f8dda).
  - The seed creates one account and one demo workspace per judge (names read from the server's `DEMO_EVALUATORS`), each with two finished AI reports copied from the voice-journey test's scripted dialogue, so judges can see a complete review without running a live interview (cd94c6e, 19bde9e). `SEED_VIDEO=1` adds one more demo workspace (2a93219).
  - Live transcript words appear as soon as they're heard: tokens carry `delay: "minimal"` (`STT_REALTIME_DELAY` overrides it; ADR-036, 63e17e6). Measured on the same recorded answer: the first word 0.5 s after speech starts instead of 1.2 s, with the same text.
  - Video calls: a session waits for both audio channels (the call and the microphone) before it completes, so the second upload is no longer refused (20aba20); the final transcript keeps one line per turn instead of joining turns (2558319); a final-transcript piece is retried before it counts as failed (86fe6b7).
  - Desktop: the app registers `chiro://` with its own folder in development (8c012db), comes to the front when the browser opens an interview (275709a), and waits up to 4 s for the transcription socket before it starts capturing, so the live words don't fall behind (29a04ac). With these, a measured live session showed each finished line about 1.1 s after the speaker paused, half a second of which is the pause itself.
  - Tests: the fake call audio stays in step with the fake microphone in end-to-end runs (742a396).
- **Verification:** unit and integration tests of the changed packages: desktop 60, worker 28 unit and 41 integration, AI 296, validation 68; typecheck clean for each.

### 2026-12-01 to 12-02 · CI fixes, a live server at chiro.cam and the judge workspace

- **Asked:** fix the four failing GitHub Actions jobs (lint, integration tests, and the AI-off and fake-AI browser tests), then put the app on a server for the judges.
- **Done outside Kiro:** the whole entry: the fixes below, the local runs of every CI job, and the deployment.
- **What came out:**
  - A real race in practice interviews: a second question sent while the first answer was still being spoken could be answered before that answer was stored. Answers now run one at a time (315ab04), with a test that reproduces it.
  - The fake AI provider didn't cover the exchanges and competencies agents added on 29 Nov, so fake mode couldn't draft a review; it does now, and the recorded eval fixtures match the current agent versions (e23abd2).
  - Dates rendered differently on the server and in the browser, which caused a hydration error that rebuilt the page and could clear the invite form; all client dates now go through one hook (1571c06).
  - Ending a practice queued its review only when a real API key was set, so in fake mode the review waited for the 5-minute sweep; it is queued at once now (a9f570d).
  - The finished sample interview is now the same one on every new database (f4cd397), and the main judge workspace gets the two finished sample reports too (745e9ce). Lint errors (ecdadb8) and tests that no longer matched ADR-030, ADR-032 and decisions D38 and D39 were brought up to date (24e6007), including isolation coverage for the Ask Copilot route.
  - The macOS desktop build stopped at `pnpm install` because one install script wasn't allowed (8d0a56e).
  - Server: a Hetzner CX23 (2 vCPU, 4 GB RAM, 4 GB swap) behind Caddy at https://chiro.cam, email through Resend, sign-ups closed, demo logins for the judges, a nightly backup. First start failed because `setup.sh` made `s3.json` readable only by root while the file store runs as another user; fixed (aa25a34).
- **What went wrong and how it was fixed:** the first local browser runs timed out because three leftover background workers were sharing the machine's last free memory; stopping them and lengthening the limits locally (not in the repository) made the runs reliable.
- **Verification:** AI-off browser tests (smoke, keyboard, roles and candidates, interview prep): 7 passed; fake-AI browser tests (practice, review): 2 passed; `pnpm lint`, `pnpm typecheck` and `pnpm format:check` clean. On the live server: health 200, valid certificate, judge and evaluator sign-in 200, wrong password 401, `/dev/outbox` 404.
