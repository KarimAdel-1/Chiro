# Requirements — Phase 0: Foundation

## Introduction

This spec sets up the base every later feature builds on: the monorepo, configuration, database, authentication, workspaces, members and invitations, role-based access control, tenant isolation, audit logging, private object storage, health checks, service skeletons and CI.

No product features (roles, candidates, interviews, AI) are built in this phase. No AI or speech provider is integrated.

Source of truth: #[[file:docs/product/spec.md]] (§2, §5 M1/M9, §8, §9, §11, §12 Phase 0).

**Exit gate:** a user can sign in, create a workspace, invite a member who accepts, and the automated tenant-isolation tests pass in CI.

## Out of scope

- Job roles, rubrics, candidates, interviews, desktop app, realtime audio, AI providers.
- Email delivery of invitations (invite links are copied manually in Phase 0).
  > **Later change (10 Nov 2026):** email was brought into Phase 0 after all: invitation, verification and password-reset emails go through a `Mailer` interface (Resend in production, a file outbox at `/dev/outbox` in development; ADR-016 in docs/architecture/decisions.md, task 10.6). The copy-link button stays.
- SSO, client organizations, billing.

## Requirements

### Requirement 1 — Monorepo and tooling

**User story:** As a developer, I want one repository with shared tooling, so that all apps and packages build, lint and test the same way.

#### Acceptance criteria

1. The repository SHALL use pnpm workspaces with `apps/web`, `apps/worker`, `apps/realtime` and packages `database`, `shared`, `validation`, `storage`, `ui`.
2. WHEN a developer runs `pnpm lint`, `pnpm typecheck` or `pnpm test` at the root THEN the command SHALL run across every app and package.
3. TypeScript SHALL run in `strict` mode in every app and package.
4. The repository SHALL include a `docker-compose.yml` that starts PostgreSQL (with pgvector) and an S3-compatible store (SeaweedFS) for local development.
5. The README SHALL document how to go from a clean clone to a running app.

### Requirement 2 — Configuration and secrets

**User story:** As an operator, I want configuration validated at startup, so that misconfiguration fails fast and secrets never end up in the repo.

#### Acceptance criteria

1. Each app SHALL validate its environment variables with a Zod schema at startup.
2. IF a required variable is missing or invalid THEN the app SHALL refuse to start and print the variable _name_ (never its value).
3. The repository SHALL include `.env.example` with placeholder values only.
4. `.env*` files other than `.env.example` SHALL be git-ignored.

### Requirement 3 — Database and migrations

**User story:** As a developer, I want a versioned schema with migrations, so that every environment has the same structure.

#### Acceptance criteria

1. The system SHALL use PostgreSQL with versioned migrations run by a single command.
2. All primary keys SHALL be UUIDs and all timestamps SHALL be stored in UTC.
3. The schema SHALL include `users`, `workspaces`, `workspace_memberships`, `invitations` and `audit_events`.
4. `workspace_memberships` SHALL have a unique constraint on (`workspace_id`, `user_id`).
5. A seed command SHALL create two demo workspaces with members, for local testing.

### Requirement 4 — Authentication

**User story:** As a user, I want to sign up and sign in securely, so that only I can access my account.

#### Acceptance criteria

1. Users SHALL be able to sign up, sign in and sign out through the selected auth provider.
2. The system SHALL NOT implement its own password hashing or session cryptography.
3. WHEN a user signs in for the first time THEN the system SHALL create a `users` row linked to the provider's user ID.
4. IF a request to a protected endpoint has no valid session THEN the system SHALL respond `401` without revealing whether the resource exists.
5. Auth configuration SHALL come from environment variables only.
6. The auth integration SHALL sit behind an internal interface, so that the provider can be replaced and the desktop app can authenticate later (Phase 3).

### Requirement 5 — Workspaces

**User story:** As a recruiter, I want to create a workspace for my agency, so that my team's data is kept separate from other customers'.

#### Acceptance criteria

1. WHEN an authenticated user creates a workspace THEN the system SHALL create it and make that user its `owner`.
2. Workspace slugs SHALL be unique.
3. A user SHALL be able to list only the workspaces they are a member of.
4. A user who belongs to several workspaces SHALL be able to switch between them.
5. Only owners SHALL be able to rename a workspace.

### Requirement 6 — Members and invitations

**User story:** As a workspace owner, I want to invite colleagues with a role, so that my team can work together with the right access.

#### Acceptance criteria

1. An owner SHALL be able to create an invitation with an email address and one of the roles `owner`, `recruiter`, `hiring_manager`, `interviewer`.
2. The system SHALL store only a hash of the invitation token and SHALL expire invitations after 7 days.
3. WHEN a signed-in user opens a valid invitation link whose email matches their account THEN the system SHALL create their membership with the invited role and mark the invitation accepted.
4. IF the invitation is expired, revoked, already used or for a different email THEN the system SHALL reject it with a clear message.
5. An owner SHALL be able to change a member's role, remove a member and revoke a pending invitation.
6. IF an action would leave a workspace with no owner THEN the system SHALL reject it.

### Requirement 7 — Role-based access control

**User story:** As a workspace owner, I want permissions to depend on each member's role, so that people only do what their job requires.

#### Acceptance criteria

1. Permissions SHALL be defined in one code module mapping each role to allowed actions.
2. Every API handler SHALL declare the permission it requires; a handler without one SHALL fail the build or a test.
3. Access SHALL be denied by default.
4. Authorization SHALL be checked on the server for every request; UI hiding is not authorization.
5. IF a user is not a member of the workspace in the request THEN the system SHALL respond `404`.
6. IF a user is a member but lacks the permission THEN the system SHALL respond `403`.

### Requirement 8 — Tenant isolation

**User story:** As a customer, I need certainty that no other customer can ever see my data.

#### Acceptance criteria

1. Every tenant-owned table SHALL have a `workspace_id` column, or be bound to one through a parent with a composite foreign key.
2. Data access to tenant-owned tables SHALL go through repository functions that require a workspace context.
3. The database SHALL enforce row-level security on tenant-owned tables, using the workspace set for the current transaction, as a second layer of protection.
4. The system SHALL NOT trust a client-supplied workspace ID without checking membership.
5. Automated tests SHALL prove that a member of workspace A cannot read, list, modify or delete workspace B's records, through either the API or the repositories.

### Requirement 9 — Audit log

**User story:** As a workspace owner, I want a record of sensitive actions, so that I can see who did what and when.

#### Acceptance criteria

1. The system SHALL record audit events for: workspace created/renamed, invitation created/revoked/accepted, member role changed, member removed.
2. Each event SHALL store workspace, actor, action, resource type, resource ID and timestamp.
3. Audit metadata SHALL NOT contain secrets, tokens or candidate content.
4. The audit event SHALL be written in the same transaction as the action it records.
5. Owners SHALL be able to list their workspace's audit events, newest first, with pagination.

### Requirement 10 — Private object storage

**User story:** As a developer, I want a safe storage helper, so that later features (CVs, recordings) can never expose files publicly.

#### Acceptance criteria

1. The storage bucket SHALL NOT allow public read or write.
2. The storage package SHALL generate upload and download URLs that are signed and expire within 15 minutes or less.
3. Object keys SHALL be prefixed with the workspace ID; the helper SHALL refuse to sign a key outside the caller's workspace.
4. Storage keys and signed URLs SHALL NOT be written to logs or audit metadata.
5. An integration test SHALL prove an object can't be read without a signed URL.

### Requirement 11 — Health and readiness

**User story:** As an operator, I want health endpoints, so that hosting can detect broken instances.

#### Acceptance criteria

1. Each server app SHALL expose a liveness endpoint that returns `200` when the process is running.
2. Each server app SHALL expose a readiness endpoint that checks its dependencies (database, storage as relevant).
3. Health responses SHALL NOT include secrets, connection strings, versions of dependencies or stack traces.

### Requirement 12 — Service skeletons

**User story:** As a developer, I want the worker and realtime services to exist from the start, so that the module boundaries are real before features arrive.

#### Acceptance criteria

1. `apps/worker` SHALL start, start a pg-boss queue on PostgreSQL, process a no-op test job, and expose health endpoints.
2. `apps/realtime` SHALL start a WebSocket server that rejects connections without a valid session, and expose health endpoints.
3. Neither service SHALL contain product logic in Phase 0.

### Requirement 13 — Continuous integration

**User story:** As a developer, I want every push checked automatically, so that broken code and isolation regressions are caught early.

#### Acceptance criteria

1. CI SHALL run install, lint, typecheck, unit tests and integration tests on every push and pull request.
2. Integration tests SHALL run against real PostgreSQL and S3-compatible services in CI.
3. Tests SHALL NOT call paid external services.
4. IF any check fails THEN CI SHALL fail.

### Requirement 14 — Minimal web UI

**User story:** As a user, I want basic screens, so that I can complete the foundation flow without developer tools.

#### Acceptance criteria

1. The web app SHALL provide: sign in/up, create workspace, workspace switcher, members page (invite, copy invite link, change role, remove, revoke), accept-invitation page, audit log page (owners only), and an empty dashboard shell with the main navigation from spec §16.1.
2. Each screen SHALL handle loading, empty, error and permission-denied states.
3. Core screens SHALL be keyboard-operable and meet WCAG 2.2 AA contrast.
