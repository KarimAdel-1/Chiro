# Tenant isolation

Kiviro is multi-tenant: every customer is a **workspace**, and one workspace must never read or change another's data. Isolation is enforced in three independent layers, so a bug in one is caught by the next. This page describes what the code does today (Phase 0). New tenant tables in later phases follow the same rules ([architecture steering](../../.kiro/steering/architecture.md)).

```mermaid
flowchart TD
  req["HTTP request / WebSocket upgrade"] --> api
  subgraph L1["Layer 1 · API (apps/web/src/server/api/with-api.ts)"]
    api["authenticate → resolve membership → can(role, permission) → validate (Zod)"]
  end
  api --> repo
  subgraph L2["Layer 2 · Repositories (packages/database)"]
    repo["functions take a Scope; only withWorkspace() creates one"]
  end
  repo --> db
  subgraph L3["Layer 3 · PostgreSQL row-level security"]
    db["app_user owns no tables → policies always apply<br/>workspace_id = app.current_workspace_id()"]
  end
```

## Layer 1: the API wrapper

Every `/api/v1` route handler is built with `withApi()`. A test (`apps/web/test/route-coverage.test.ts`) fails if any route exports a handler that isn't. For workspace routes the wrapper:

1. authenticates the session (401);
2. parses the path parameters (400);
3. looks up the caller's membership with `app.get_membership` (**404** if none, so other workspaces' IDs are indistinguishable from IDs that don't exist);
4. checks the permission with `can(role, permission)` from `packages/shared` (403);
5. parses the body (400);
6. runs the handler inside `withWorkspace` (layer 2);
7. maps domain errors to safe responses.

Mutations also need a same-origin request and a JSON body under 1 MB. The realtime service applies the same deny-by-default rule to WebSockets: the session is verified before the handshake completes (otherwise close `4401`), foreign browser origins are refused, and every frame is validated with Zod.

## Layer 2: scoped repositories

Repository functions that touch tenant data take a `Scope`. The only way to get one is `withWorkspace(db, { workspaceId, userId }, fn)` (`packages/database/src/context.ts`), which:

- checks both IDs are UUIDs;
- opens a transaction and runs `set_config('app.workspace_id', …, true)` and `set_config('app.user_id', …, true)`. The `true` makes the settings **transaction-local**, so they can't leak to the next request that reuses the pooled connection;
- passes `fn` a frozen `Scope` that is only valid inside the callback.

Audit events are written with the same `Scope`, so an action and its audit record commit or roll back together.

## Layer 3: PostgreSQL row-level security

- **Two roles.** `app_migrator` owns the schema and runs migrations. `app_user` is what the apps connect as. It owns no tables, so RLS always applies to it. Roles come from `infra/postgres/init/01-roles.sql` (the same file is used by Docker, `pnpm db:local`, `pnpm db:bootstrap` and the test harness).
- **Policies** (`packages/database/drizzle/0001_rls_and_grants.sql`): each tenant table has `ENABLE ROW LEVEL SECURITY` and a policy `USING (workspace_id = app.current_workspace_id()) WITH CHECK (…)`. Without a context, queries return no rows and inserts fail. `users` is visible only as yourself or as a member of the current workspace, and is updatable only as yourself. `audit_events` is append-only for `app_user` (`SELECT`, `INSERT` grants only).
- **Not `FORCE`d, deliberately.** The owner (`app_migrator`) bypasses RLS. That is what lets the few functions below do their narrow cross-workspace lookups. Nothing else runs as the owner at runtime.
- **Composite foreign keys** (from Phase 1): child tables carry `workspace_id` and reference the parent's `(workspace_id, id)`, so a row can't point at a parent in another workspace even through a bug in application code.
- **Job queue.** pg-boss tables live in their own `pgboss` schema (owned by `app_user`). Jobs carry IDs only, never candidate content, and handlers load data through `withWorkspace`.

## The `SECURITY DEFINER` exceptions

Some lookups have to happen _before_ a workspace context exists. They are the only runtime paths that see across workspaces. Each one has a pinned `search_path`, is executable only by `app_user` (`REVOKE ALL … FROM PUBLIC`), returns the minimum columns, and has its own integration test (`packages/database/src/rls.int.test.ts`).

| Function                                 | Why it exists                                                          | What it returns                                                                                                                                                          |
| ---------------------------------------- | ---------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `app.get_membership(user_id, workspace)` | Layer 1 needs the caller's role before it can open a workspace scope.  | Membership ID and role for that one pair, or nothing.                                                                                                                    |
| `app.list_my_workspaces(user_id)`        | The workspace switcher and `/api/v1/me` list _my_ workspaces.          | ID, name, slug and role for workspaces this user belongs to.                                                                                                             |
| `app.find_invitation_by_token_hash(h)`   | Accepting an invitation happens before the user is a member.           | The one invitation with that SHA-256 token hash (status fields, no token).                                                                                               |
| `app.upsert_user(provider_id, email, …)` | Creates our `users` row on first sign-in (no `INSERT` grant on users). | The user's ID. Read-only fast path when nothing changed (0003); safe under concurrent first sign-ins, and still refuses a different identity with the same email (0004). |

Adding a new `SECURITY DEFINER` function is a security-boundary change: it needs a reason in this table, the same hardening, and its own test.

## Files and storage

Object keys are always `workspaces/<workspaceId>/…` (`packages/storage`, `buildKey`). `signUpload`/`signDownload` refuse any key outside the caller's prefix, reject `..`, empty and other unsafe segments, and issue URLs that expire within 15 minutes (upload size is part of the signature). The bucket is private, and storage keys and permanent URLs are never returned to clients.

## How it's tested

- **RLS** (`packages/database/src/rls.int.test.ts`): migrations apply from empty; no context returns no rows; context returns only own rows; a mismatched `workspace_id` insert fails; each `SECURITY DEFINER` function returns only what it should.
- **Endpoint isolation suite** (`apps/web/test/isolation.int.test.ts`): workspaces A and B with members, invitations and audit events. For every workspace-scoped route and method, a member of A using B's IDs gets 404 and B's data is unchanged; a non-member gets 404; a member without the permission gets 403. The suite fails if a route is missing from its table. Mutation check: removing the membership check in `withApi` makes 18 isolation tests fail.
- **Storage** (`packages/storage`): a fast-check property test (a built key is always in scope for its own workspace and never for another), plus integration tests against a real SeaweedFS.
- **Realtime**: unauthenticated and forged sessions are closed with 4401; foreign origins are refused.
- **CI** runs all of the above on real PostgreSQL and SeaweedFS containers.
