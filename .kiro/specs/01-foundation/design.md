# Design — Phase 0: Foundation

## Overview

A pnpm + Turborepo monorepo with three server apps (`web`, `worker`, `realtime`) and shared packages. Tenant isolation has three layers:

1. **API layer:** every handler goes through `withApi()`, which authenticates, resolves membership, checks the permission and validates input.
2. **Repository layer:** functions that touch tenant data require a `WorkspaceContext`.
3. **Database layer:** PostgreSQL row-level security (RLS) keyed on a per-transaction setting, plus composite foreign keys.

## Technology choices

| Concern          | Choice                                                             | Notes                                                             |
| ---------------- | ------------------------------------------------------------------ | ----------------------------------------------------------------- |
| Runtime          | Node.js 24 LTS                                                     | Pin in `.nvmrc` and `engines`                                     |
| Monorepo         | pnpm workspaces + Turborepo                                        | Cached `lint`/`typecheck`/`test`/`build` tasks                    |
| Web              | Next.js (App Router), React, Tailwind                              | Route handlers under `/api/v1`                                    |
| ORM / migrations | Drizzle ORM + drizzle-kit                                          | SQL-close; supports composite FKs; RLS policies in SQL migrations |
| Validation       | Zod                                                                | Shared schemas in `packages/validation`                           |
| Queue            | pg-boss on PostgreSQL                                              | Worker skeleton only                                              |
| WebSocket        | `ws`                                                               | Realtime skeleton only                                            |
| Storage          | AWS SDK v3 S3 client; SeaweedFS (S3 API) locally and on the server | `packages/storage`                                                |
| Lint/format      | ESLint (flat config) + Prettier                                    |                                                                   |
| Tests            | Vitest (unit + integration), Playwright (E2E smoke)                |                                                                   |
| CI               | GitHub Actions with service containers                             |                                                                   |

### Auth provider: Better Auth (decided, ADR-005)

The requirements need a provider that handles credentials and sessions, can be swapped, and can later sign in the desktop app through a browser-based flow.

| Option                                                      | Pros                                                                             | Cons                                                                                                            |
| ----------------------------------------------------------- | -------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| **Better Auth** (open-source library, runs on our Postgres) | No external dependency or per-user cost; data stays in our DB; TypeScript-native | We operate it; we own security updates                                                                          |
| **Clerk** (managed)                                         | Fully managed; MFA and bot protection included; fast setup                       | External dependency and cost; candidate-adjacent user data held by a third party; desktop flow needs extra work |

**Decision (9 Nov 2026):** Better Auth, for production as well (see docs/architecture/decisions.md ADR-005). The app talks only to the internal `AuthService` interface below, so the provider stays replaceable.

## Repository layout (Phase 0)

```
apps/
  web/        Next.js: UI + /api/v1 route handlers
  worker/     pg-boss worker + health server
  realtime/   ws server + health server
packages/
  database/   drizzle schema, migrations, RLS SQL, db client, repositories, withWorkspace()
  shared/     domain types, errors, permission map
  validation/ zod schemas (env, API inputs/outputs)
  storage/    private S3 helper (signed URLs, key scoping)
  ui/         shared React components (buttons, forms, tables, states)
tests/
  e2e/          Playwright smoke test
(integration tests sit next to the code as *.int.test.ts,
 e.g. apps/web/test/isolation.int.test.ts for tenant isolation)
.github/workflows/ci.yml
docker-compose.yml   postgres (pgvector), seaweedfs (+ bucket init)
.env.example
```

## Data model

All tables: `id uuid pk default gen_random_uuid()`, `created_at timestamptz default now()`.

```
users
  id, auth_provider_id (unique), email (unique, lower-cased), display_name, created_at, updated_at

workspaces
  id, name, slug (unique), plan (default 'free'), created_at, updated_at

workspace_memberships            -- tenant-owned
  id, workspace_id → workspaces, user_id → users,
  role enum('owner','recruiter','hiring_manager','interviewer'),
  created_at, updated_at
  unique (workspace_id, user_id)
  unique (workspace_id, id)      -- target for composite FKs later

invitations                      -- tenant-owned
  id, workspace_id → workspaces, email (lower-cased), role, token_hash (unique),
  invited_by → users, expires_at, accepted_at?, accepted_by?, revoked_at?, created_at
  index (workspace_id, email) where accepted_at is null and revoked_at is null

audit_events                     -- tenant-owned, append-only
  id, workspace_id → workspaces, actor_user_id? → users, action text,
  resource_type text, resource_id uuid?, metadata jsonb default '{}', created_at
  index (workspace_id, created_at desc)
```

Auth-library tables (`auth.user`, `auth.session`, `auth.account`, `auth.verification`) live in a separate `auth` schema and are not tenant-owned. `app_user` has DML on them; only Better Auth uses them. `public.users.auth_provider_id` = `auth.user.id`.

**Composite FK pattern** (for later phases, documented now): child tables carry `workspace_id` and reference `(workspace_id, id)` of their parent, so a child can never point to a parent in another workspace.

### Row-level security

- The app connects as role `app_user`, which does **not** own the tables, so RLS always applies to it. Migrations run as `app_migrator` (the owner).
- Each tenant-owned table: `ENABLE ROW LEVEL SECURITY` + policy
  `USING (workspace_id = current_setting('app.workspace_id', true)::uuid)` with the same `WITH CHECK`.
  RLS is deliberately **not** `FORCE`d: the owner (`app_migrator`) bypasses it, which is what lets the few `SECURITY DEFINER` functions below do their narrow cross-workspace lookups. Nothing else runs as the owner at runtime.
- `users` has its own policy: a row is visible if it is the current user (`app.user_id`) or a member of the current workspace.
- `audit_events` is append-only for `app_user` (`SELECT`, `INSERT` only).
- Emails are stored lower-cased (check constraint) instead of using the `citext` extension, to keep hosting requirements minimal.
- `withWorkspace(ctx, fn)` opens a transaction, runs `SELECT set_config('app.workspace_id', $1, true)` (transaction-local), then calls `fn(tx)`. Outside it, tenant tables return no rows.
- Pre-membership lookups that must cross workspaces (listing _my_ workspaces, accepting an invitation by token) use narrowly scoped `SECURITY DEFINER` SQL functions:
  - `app.list_my_workspaces(user_id)`
  - `app.find_invitation_by_token_hash(hash)`
  - `app.get_membership(user_id, workspace_id)`
  - `app.upsert_user(auth_provider_id, email, display_name)`: creates/updates our `users` row on sign-in (there is no `INSERT` grant on `users`). Added with task 4.3; made safe for concurrent first sign-ins in migration 0004.

  These are the only bypasses, and each one has its own test. See `docs/architecture/tenant-isolation.md`.

  > **Later changes:** migration `0011_upsert_user_advisory_lock.sql` (14 Nov 2026) made `app.upsert_user` take a transaction-scoped advisory lock on the email, because the 20-way race test still deadlocked occasionally. Migration `0014_sweep_workspace_ids.sql` (17 Nov 2026, spec 06) added a fifth function, `app.list_workspace_ids()`, which returns workspace IDs only so scheduled sweeps can visit each workspace through `withWorkspace()`.

## Components and interfaces

### `AuthService` (packages/shared interface, implemented in apps/web)

```ts
interface AuthService {
  getSession(
    req: Request,
  ): Promise<{ authProviderId: string; email: string; name?: string } | null>;
}
```

`resolveUser(session)` upserts the `users` row on first sign-in (Req 4.3).

### Permissions (packages/shared)

```ts
type Role = "owner" | "recruiter" | "hiring_manager" | "interviewer";
type Permission =
  | "workspace.read"
  | "workspace.update"
  | "members.read"
  | "members.invite"
  | "members.update_role"
  | "members.remove"
  | "invitations.revoke"
  | "audit.read";

const PERMISSIONS: Record<Role, readonly Permission[]> = {
  owner: [
    "workspace.read",
    "workspace.update",
    "members.read",
    "members.invite",
    "members.update_role",
    "members.remove",
    "invitations.revoke",
    "audit.read",
  ],
  recruiter: ["workspace.read", "members.read"],
  hiring_manager: ["workspace.read", "members.read"],
  interviewer: ["workspace.read"],
};
export const can = (role: Role, p: Permission) => PERMISSIONS[role].includes(p);
```

Later phases add permissions here; the matrix is unit-tested as a snapshot so changes are deliberate.

### `withApi` handler wrapper (apps/web)

```ts
withApi({
  permission: "members.invite",           // required (type-level), or `public: true` for health
  params: z.object({ workspaceId: z.string().uuid() }),
  body: InviteMemberInput,
  handler: async ({ ctx, body }) => { ... } // ctx: { user, workspaceId, role }
});
```

Steps:

1. Authenticate (401).
2. Parse params (400).
3. `app.get_membership` (404 if none).
4. `can()` (403).
5. Parse body (400).
6. Run the handler inside `withWorkspace`.
7. Map domain errors to responses.

Error body: `{ "error": { "code": "FORBIDDEN", "message": "..." } }`.

Implemented as three overloads: `access: "public"`, `access: "authenticated"` (no workspace), or `permission` (workspace-scoped). Mutations also pass a same-origin check (`Origin` must equal `APP_URL`; `Sec-Fetch-Site: cross-site` is refused); bodies must be `application/json` (415) and ≤ 1 MB (413). Every response gets `x-request-id` and `cache-control: no-store`. A test enumerates all route modules and asserts each exports handlers built with `withApi` (Req 7.2).

### Repositories (packages/database)

`workspaces.ts`, `memberships.ts`, `invitations.ts`, `audit.ts`. Every function takes `tx` from `withWorkspace`. The service layer writes audit events inside the same `tx` (Req 9.4).

### Storage (packages/storage)

```ts
createStorage(config).signUpload(ctx, { key, contentType, maxBytes }) // ≤ 15 min
createStorage(config).signDownload(ctx, { key })                       // ≤ 15 min
buildKey(workspaceId, ...parts) => `workspaces/${workspaceId}/...`
```

`signUpload`/`signDownload` throw if the key doesn't start with `workspaces/${ctx.workspaceId}/`. The bucket is created private by the compose init script; no public policy.

### API endpoints (Phase 0)

| Method   | Path                                                        | Permission                           |
| -------- | ----------------------------------------------------------- | ------------------------------------ |
| GET      | `/api/health`, `/api/ready`                                 | public                               |
| GET      | `/api/v1/me`                                                | authenticated                        |
| GET      | `/api/v1/workspaces`                                        | authenticated (own memberships only) |
| POST     | `/api/v1/workspaces`                                        | authenticated                        |
| GET      | `/api/v1/workspaces/:workspaceId`                           | workspace.read                       |
| PATCH    | `/api/v1/workspaces/:workspaceId`                           | workspace.update                     |
| GET      | `/api/v1/workspaces/:workspaceId/members`                   | members.read                         |
| PATCH    | `/api/v1/workspaces/:workspaceId/members/:membershipId`     | members.update_role                  |
| DELETE   | `/api/v1/workspaces/:workspaceId/members/:membershipId`     | members.remove                       |
| GET/POST | `/api/v1/workspaces/:workspaceId/invitations`               | members.invite                       |
| DELETE   | `/api/v1/workspaces/:workspaceId/invitations/:invitationId` | invitations.revoke                   |
| POST     | `/api/v1/invitations/accept` (`{ token }`)                  | authenticated                        |
| GET      | `/api/v1/workspaces/:workspaceId/audit-events?cursor=`      | audit.read                           |

### Invitation flow

1. The owner creates an invitation. The server generates 32 random bytes and stores `sha256(token)`. The raw token is returned **once**, inside the invite link `APP_URL/invite/<token>`. The UI shows a copy button. The token is never logged.
2. The invitee signs in and opens the link; `POST /invitations/accept`.
3. The server hashes the token, calls `app.find_invitation_by_token_hash`, and checks it is not expired, revoked or accepted, and that the email matches the signed-in user (case-insensitive).
4. In one transaction: insert the membership, mark the invitation accepted, write the audit event.

### Last-owner rule

Role changes and removals run in a transaction that locks the workspace's owner memberships (`SELECT ... FOR UPDATE`) and rejects the change if the owner count would become 0 (`LAST_OWNER` error).

### Worker and realtime skeletons

- **worker:**
  - validates env
  - starts pg-boss on `DATABASE_URL` (its own `pgboss` schema)
  - registers a `system.ping` job that returns `ok`
  - HTTP `/health` and `/ready` (database ping)
- **realtime:**
  - validates env
  - runs a `ws` server
  - on upgrade, verifies the session through `AuthService`, closing with `4401` if invalid (as built in task 9: a `SessionVerifier` that calls the web app's `GET /api/v1/me` with the caller's cookie and fails closed)
  - echoes a `{type:"ping"}` message
  - HTTP `/health` and `/ready`

## Configuration (Phase 0 variables)

```
NODE_ENV, APP_URL
DATABASE_URL            # app_user
DATABASE_MIGRATION_URL  # app_migrator
BETTER_AUTH_SECRET, BETTER_AUTH_URL
OBJECT_STORAGE_ENDPOINT, OBJECT_STORAGE_REGION, OBJECT_STORAGE_BUCKET,
OBJECT_STORAGE_ACCESS_KEY_ID, OBJECT_STORAGE_SECRET_ACCESS_KEY
REALTIME_PORT, WORKER_HEALTH_PORT
SENTRY_DSN              # optional
```

## Error handling

- Domain errors (`NotFound`, `Forbidden`, `Conflict`, `LastOwner`, `InvitationInvalid`, `Validation`) map to HTTP codes in `withApi`.
- Unknown errors return `500 { code: "INTERNAL" }`, logged with a request ID and no request body.
- Logger: structured JSON (pino) with a redaction list (`authorization`, `cookie`, `token`, `*.secret`, `email` in production).

## Testing strategy

- **Unit:** permission matrix snapshot, `can()`, env schemas, `buildKey` and key-scope checks, invitation token hashing and expiry, last-owner rule logic, error mapping.
- **Integration** (real PostgreSQL: the embedded test harness locally, a `pgvector/pgvector:pg17` service container in CI; SeaweedFS for storage tests):
  - migrations apply from empty
  - RLS returns 0 rows without context and only own rows with context; insert with a mismatched `workspace_id` fails
  - **tenant isolation suite:** two workspaces; for every Phase 0 endpoint, a member of A calling with B's IDs gets 404 and B's data is unchanged
  - invitation accept: happy path plus expired, revoked, reused and wrong-email cases
  - last-owner rejection, including two concurrent demotions
  - audit event written with the action and absent if the action rolls back
  - storage: unsigned GET fails, signed GET works, cross-workspace key is refused
  - worker ping job processed; realtime rejects unauthenticated sockets
  - route-coverage test: every route uses `withApi`
- **E2E (Playwright smoke):** sign up → create workspace → invite → second user accepts → sees the members list; first user sees the audit log.
- Auth in tests: a test-only `AuthService` implementation selected when `NODE_ENV=test`; it can never be enabled in production (startup assertion).
