# Design: Interview Prep (Phase 2)

Requirement numbers (`Req n.m`) and decisions (`D1` to `D10`) refer to `requirements.md` in this folder. Rev 2 applies `docs/kiro/reviews/spec-05-crew-review.md`; the review's IDs (B1–B5, S1–S10, A1–A11) are given in brackets where a section answers one.

Changes made after the build (spec 03's policy loader, prompt `interview.prep.questions` v2, ADR-029 interview languages, the five-language UI, ADR-035 token savings) are listed under "Later changes" in `requirements.md` and noted in place below.

Names of existing code were checked against the repo:

- `packages/database/src/schema.ts`: `job_requirements`, `rubric_versions` (`status` `draft | published`, `locked_at`), `rubric_competencies`, `candidate_profiles` (no `unique (workspace_id, id)` yet), `applications` (`stage_id`), `pipeline_stages.kind` (`stage_kind`: `active | hired | closed`), `job_role_hiring_managers`, `workspace_memberships_workspace_user`, `workflow_runs` (`input_ref`, `status`: `queued | running | awaiting_human | succeeded | failed | cancelled`, `error_code`, no count columns), `profile_origin` (`ai | reviewed | seed`).
- `packages/database/drizzle/0006_roles_candidates_rls_and_locks.sql`: one permissive `<table>_isolation` policy per table on `workspace_id = app.current_workspace_id()`; rubric lock triggers with SQLSTATE `KV001` (mapped to `RUBRIC_LOCKED` in `repositories/rubrics.ts`). `KV001` is the only custom SQLSTATE so far.
- `packages/database/src/repositories/ai-runs.ts`: `latestWorkflowRunFor(scope, type, key, value)`, `deleteWorkflowRunsForInput(scope, key, values)` (deletes runs by `input_ref[key]`; checkpoints cascade).
- `packages/ai`: `WorkflowRunner.start(workspace, type, input, { idempotencyKey })` opens its own transaction (`runtime/runner.ts`); `execute` runs with `userId = run.createdBy`, which is `null` for worker-started runs (`apps/worker/src/jobs/ai.ts`, `system()`); checkpoints are deleted on success or cancel and kept on failure. `package.json` exports `.`, `./testing` and `./start` (`start.ts`: `WorkflowRunner`, `WORKFLOW_SPECS`, `DEFAULT_AI_LIMITS`, `AiError`). `workflows/{specs,cv-parse,rubric-draft,runtime}.ts`; `registry/agents.ts` (`AgentDefinition`: `id`, `version`, `description`, `tier`, `prompt`, `input`, `output`, `tools`, `maxIterations`, `budget { maxInputTokens, maxOutputTokens, maxCostUsd }`, `timeoutMs`, `retry`, `permissions`); `safety/blocklist.ts` (`checkBlocklist(text, context)`, `normalise`; imports nothing), `safety/locate.ts` (`locateQuote`; imports nothing), `safety/grounding.ts` (`checkGrounding`, `profileFactLookup`), `safety/classifier.ts` (`SafetyFilter`), `safety/untrusted.ts` (`wrapUntrusted`, sources `cv | transcript | document | tool`).
- `packages/validation`: `api/candidates.ts` (`ProfileFact` with the inline regex `^f_[a-z0-9]{8,}$`, `CandidateProfileData.claims`), `env.ts` (`aiConfigured`, `AI_DISABLED`), `jobs.ts` (`JOBS`, `JOB_PAYLOADS`, `JOB_QUEUE_OPTIONS`).
- `packages/shared/src/{permissions,errors,pipeline}.ts`: `isLimitedToAssignedRoles`, `ErrorCode`, `STAGE_KINDS`, `ANCHOR_LEVELS`.
- `apps/web/src/server`: `api/with-api.ts` (one `permission` per route), `ai.ts` (`aiEnabled()`, `getWorkflowStarter()`, `mapAiStartError`), `jobs.ts` (`enqueue(scope, name, payload)` in the request transaction), `services/visibility.ts` (`visibleRoleIds`, `canSeeRole`), `services/candidates.ts` (`requireVisibleCandidate`, `removeCandidate` calling `deleteWorkflowRunsForInput(scope, "documentId", …)`), `services/rubrics.ts` (`toDraftView(run)`, start inside the service).

`hiring_policies` doesn't exist yet (spec 03 design). No application-delete service exists.

## Overview

```
Schedule (web, one transaction)          Plan (worker)                                  Use
------------------------------------     --------------------------------------------   ------------------------------
POST interviews                          interview.prep.start job                       Prep page (interviewer-only)
  -> interviews + participants             -> runner.start("interview.prep")              plan + sources + key points
  -> plan row (revision 1)               ai.workflow.run job                              source drawer from the payload
  -> lock rubric version                   load (code, Scope) -> coverage_claims (agent)  candidate "CV vs requirements"
  -> enqueue interview.prep.start          -> carry_over (code) -> questions (agent)      spec 06 reads plan items
     (AI enabled only)                     -> answer_guide (agent) -> validate (code)
                                           -> safety (blocklist + classifier)
Generate / more / regenerate (web)         -> repair once | template (code)
  -> @ii/ai/start runner.start             -> persist (code, one transaction)
Edit plan (web, no AI)
  items: ai_* and human values apart     Status shown = PrepStatus derived from the latest run
  revision check, blocklist on edits
```

Principles: AI drafts, a person edits. Routing, permissions, ID checks, source checks, merging and arithmetic are code. The model does judgement only: how well the CV covers a requirement, which facts are worth probing, how to word a question, what a good answer contains.

## Shared contracts (spec 06 imports these) [A1, A3–A7, A10]

`packages/validation/src/sources.ts` (new) owns the one `SourceRef` and `KeyPoint`. `ProfileFactId` is exported from `api/candidates.ts` and `ProfileFact.id` uses it (no behaviour change).

```ts
// packages/validation/src/api/candidates.ts
export const ProfileFactId = z.string().regex(/^f_[a-z0-9]{8,}$/);

// packages/validation/src/sources.ts
export const SourceRef = z.discriminatedUnion("kind", [
  z.strictObject({
    kind: z.literal("cv"),
    factId: ProfileFactId,
    quote: z.string().min(1).max(400),
    charStart: z.int().min(0).optional(), // located span in the CV text, set by code
    charEnd: z.int().min(1).optional(),
  }),
  z.strictObject({ kind: z.literal("requirement"), requirementId: z.uuid() }), // job_requirements.id
  z.strictObject({
    kind: z.literal("competency"),
    competencyId: z.uuid(), // rubric_competencies.id
    anchorLevel: z.enum(ANCHOR_LEVELS).optional(), // when a key point cites an anchor
  }),
  z.strictObject({ kind: z.literal("plan_item"), planItemId: z.uuid() }), // interview_plan_items.id
  z.strictObject({ kind: z.literal("previous_report"), reportId: z.uuid() }), // FR-403; reports later
]);
// Spec 06 adds its `transcript` and `kb_chunk` members to this union; spec 05's plan validator
// accepts only the kinds above.

export const KeyPoint = z.strictObject({
  text: z.string().min(1).max(160), // and at most 25 words, checked in code
  sources: z.array(SourceRef).min(1).max(3),
});
```

`packages/validation/src/api/interviews.ts`:

- `INTERVIEW_STATUSES = ["scheduled", "in_progress", "syncing", "completed", "failed", "cancelled"]` and `InterviewStatus`. The database enum uses the same list (A1).
- `PREP_STATUSES = ["none", "queued", "running", "ready", "failed"]` and `PrepStatus` (A10), plus `PrepStatusView { status, errorCode?, updatedAt }`.
- Coverage entry, claim, gap, carry-over item, plan item, plan view, and every request body below.

The board mapping lives in `apps/web/src/lib/views/interviews.ts` as `toBoardStatus(status, { reportApproved })`, an exhaustive switch over `InterviewStatus` (A7):

| `interviews.status`      | Board status                                                      | Tab                         |
| ------------------------ | ----------------------------------------------------------------- | --------------------------- |
| `scheduled`              | `"scheduled"`                                                     | Upcoming                    |
| `in_progress`, `syncing` | `"live"`                                                          | Upcoming                    |
| `completed`              | `"awaiting_review"`; `"completed"` once spec 03 approves a report | Awaiting review / Completed |
| `failed`                 | `"failed"` (new)                                                  | Awaiting review             |
| `cancelled`              | `null` (hidden from the board; shown on the candidate profile)    | none                        |

The `Interview` view type moves from `lib/demo/app-data.ts` to `lib/views/interviews.ts` with `scheduledAt` (ISO), `durationMin`, `mode?` (unset until spec 06 records a capture mode, D1), `interviewers`, `prepStatus` and the `"failed"` status; the demo file re-exports it until nothing imports the demo. Spec 06 extends this function and type (labels "In progress" and "Syncing", live updates, the failed reason); it doesn't redefine them. In Phase 2 only `scheduled` and `cancelled` rows exist, and `reportApproved` is always false.

## Data model

New migration `0012_interview_prep.sql` (the last existing one is `0011`). Drizzle definitions go in `packages/database/src/schema.ts`, next to the spec 04 tables, with the same helpers (`workspaceId()`, `timestamps`). UUID keys, UTC timestamps. Every table has `workspace_id`, RLS and composite foreign keys `(workspace_id, x_id)`, like `job_requirements`. Foreign keys to parents use the default `NO ACTION` unless a cascade is listed, so a workspace deletion can delete rows in any order (Req 12.7) [S8].

The migration also adds `unique (workspace_id, id)` to `candidate_profiles` (additive) so plans can reference a profile [S8].

### `interview_round_types` (D1)

| Column                     | Type             | Notes                                                |
| -------------------------- | ---------------- | ---------------------------------------------------- |
| `id`                       | uuid PK          | `unique (workspace_id, id)`                          |
| `workspace_id`             | uuid             |                                                      |
| `key`                      | text             | `unique (workspace_id, key)`; target of the FK below |
| `label`                    | text             |                                                      |
| `default_duration_min`     | integer          | Check 10 to 240                                      |
| `position`                 | integer          | Display order                                        |
| `archived_at`              | timestamptz null | Archived, never deleted, like `pipeline_stages`      |
| `created_at`, `updated_at` | timestamptz      | `timestamps`                                         |

Defaults (`screening` 30, `technical` 60, `behavioural` 45, `final` 45) live in `packages/shared/src/interviews.ts` as `DEFAULT_ROUND_TYPES`. The migration backfills them for existing workspaces, `createWorkspace` inserts them in its transaction (as spec 04 does for stages), and the seed script inserts them.

### `interviews`

| Column                     | Type                    | Notes                                                                                       |
| -------------------------- | ----------------------- | ------------------------------------------------------------------------------------------- |
| `id`                       | uuid PK                 | `unique (workspace_id, id)` for child FKs                                                   |
| `workspace_id`             | uuid                    |                                                                                             |
| `application_id`           | uuid                    | FK `(workspace_id, application_id)` to `applications`, on delete cascade (Req 12.3)         |
| `rubric_version_id`        | uuid                    | FK `(workspace_id, rubric_version_id)` to `rubric_versions`, `NO ACTION` (Req 2.2) [S8]     |
| `round_type`               | text                    | FK `(workspace_id, round_type)` to `interview_round_types (workspace_id, key)`, `NO ACTION` |
| `scheduled_at`             | timestamptz             | UTC                                                                                         |
| `planned_duration_min`     | integer                 | Not null, check 10 to 240; default from the round type in the service (Req 2.1) [B3, A2]    |
| `status`                   | enum `interview_status` | All six values; default `scheduled` (Req 2.4) [A1]                                          |
| `note`                     | text null               | At most 1,000 characters (check constraint)                                                 |
| `created_by`               | uuid FK users           |                                                                                             |
| `created_at`, `updated_at` | timestamptz             | `timestamps`                                                                                |

Spec 06 writes `in_progress`, `syncing`, `completed` and `failed` through `transitionSession` and its own trigger on `interview_sessions`; this spec writes only `scheduled` (insert) and `cancelled`. No `consent_*` column: consent is spec 06's `interview_consents` table [A9]. No planned mode column (D1).

Constraints and triggers:

- Trigger `interviews_guard` (SQLSTATE `KV002`, mapped to `INTERVIEW_STARTED`): rejects a change of `rubric_version_id` once a plan item exists for the interview or `status <> 'scheduled'` (Req 2.3); rejects an insert whose status isn't `scheduled`. SQLSTATE `KV003` (mapped to `INTERVIEW_CANCELLED`): rejects any change to a `cancelled` row and a move to `cancelled` from any status but `scheduled` (D10). Moves among spec 06's statuses are left to spec 06's trigger. Like `0006`, the guard ignores cascading deletes (`pg_trigger_depth() > 1`).
- Rubric lock on create (Req 2.2): `rubric_versions.locked_at` is the lock column; once set, the `0006` trigger blocks changes to the version and its competencies. The schedule service sets `locked_at = now()` where it is null, in the transaction that inserts the interview, and an `AFTER INSERT` trigger on `interviews` does the same in SQL, so any insert path locks the version.
- Indexes `(workspace_id, scheduled_at)` and `(workspace_id, application_id)`.
- No column and no call that can change an application's stage. Scheduling refuses when the application's stage `kind <> 'active'` (Req 2.8) [S10] and never calls the stage-move service (static test, task 5.6).

### `interview_participants`

| Column         | Type        | Notes                                                            |
| -------------- | ----------- | ---------------------------------------------------------------- |
| `id`           | uuid        |                                                                  |
| `workspace_id` | uuid        |                                                                  |
| `interview_id` | uuid        | FK `(workspace_id, interview_id)` to `interviews`, cascade       |
| `user_id`      | uuid        | FK `(workspace_id, user_id)` to `workspace_memberships`, cascade |
| `created_at`   | timestamptz |                                                                  |

`unique (interview_id, user_id)` (Req 2.6). The composite FK to `workspace_memberships` blocks assigning a member of another workspace; the service refuses hiring managers (D2). Removing a member deletes their rows, which can leave an interview with no interviewer (Req 2.9). Every Phase 2 row is an interviewer. spec.md §8 also lists candidate and other participants; whichever spec first needs them adds a `kind` column then [A8].

### `interview_plans`

One current plan per interview (D7), plus at most one coverage-only analysis per application (Req 11.2).

| Column                     | Type             | Notes                                                                                                                   |
| -------------------------- | ---------------- | ----------------------------------------------------------------------------------------------------------------------- |
| `id`                       | uuid             | `unique (workspace_id, id)`                                                                                             |
| `workspace_id`             | uuid             |                                                                                                                         |
| `interview_id`             | uuid null        | FK to `interviews`, cascade. Null for a coverage-only analysis                                                          |
| `application_id`           | uuid             | FK to `applications`, cascade. Always set                                                                               |
| `revision`                 | integer          | Starts at 1, +1 on every write. Used for the 409 check (Req 7.5)                                                        |
| `question_count`           | integer          | 3 to 20 (check). Default 8 (D4)                                                                                         |
| `mix_technical_pct`        | integer          | 0 to 100 in steps of 10 (check); behavioural share is the rest                                                          |
| `profile_id`               | uuid null        | FK `(workspace_id, profile_id)` to `candidate_profiles`, `on delete set null (profile_id)` [S8]. Null when none existed |
| `coverage`                 | jsonb            | Coverage entries, validated with Zod before every write                                                                 |
| `claims`                   | jsonb            | Claims to verify                                                                                                        |
| `gaps`                     | jsonb            | Gaps                                                                                                                    |
| `carry_over`               | jsonb            | Items from earlier rounds, or empty                                                                                     |
| `generation`               | jsonb null       | Record of the last persisted run (below) [B4]                                                                           |
| `start_error_code`         | text null        | Safe code when the `interview.prep.start` job couldn't start a run (`ai_budget_exceeded`, `ai_busy`)                    |
| `start_error_at`           | timestamptz null |                                                                                                                         |
| `generated_at`             | timestamptz null | Last AI persist                                                                                                         |
| `created_at`, `updated_at` | timestamptz      |                                                                                                                         |

`unique (interview_id) where interview_id is not null`; `unique (application_id) where interview_id is null`. Coverage, claims, gaps and carry-over are replaced as a whole on each generation and never edited by a person; anything a person edits lives in plan items. There is no plan status column and no run ID column: the shown status is derived from the run (below) [B4].

JSON shapes (Zod in `api/interviews.ts`):

- Coverage entry: `{ requirementId, level: 'strong' | 'partial' | 'none', note (≤ 40 words), sources: SourceRef[] }`.
- Claim: `{ factId, reason (≤ 20 words), sources: [cv source of that fact] }`. The claim's text is the stored fact text, never model text [S5].
- Gap: `{ requirementId, sources: [{ kind: 'requirement', requirementId }] }`.
- Carry-over item: `{ kind: 'question_not_asked', planItemId, fromInterviewId, sources: [{ kind: 'plan_item', planItemId }] }`; the text shown is the earlier item's current text [A3].
- `generation`: `{ origin: 'ai' | 'seed', workflowRunId?, mode, agents: [{ id, version, prompt, promptVersion }], policyVersion: number | null, dropped: { UNKNOWN_ID, QUOTE_NOT_FOUND, NO_SOURCE, BLOCKED, TOO_LONG, DUPLICATE: number }, mixOff: boolean }`. Counts only, no content (Req 5.5, 16.4).

### `interview_plan_items`

One row per question, with its key points, so reorder, pin, soft delete and the revision check are plain updates.

| Column                     | Type                      | Notes                                                                               |
| -------------------------- | ------------------------- | ----------------------------------------------------------------------------------- |
| `id`                       | uuid                      | Stable; `unique (workspace_id, id)`, the target of spec 06's `plan_item_id` FK [A3] |
| `workspace_id`             | uuid                      |                                                                                     |
| `plan_id`                  | uuid                      | FK `(workspace_id, plan_id)` to `interview_plans`, cascade                          |
| `position`                 | integer                   | Display order                                                                       |
| `origin`                   | enum `plan_item_origin`   | `ai`, `human`, `template`, `seed` (Req 7.2, 8.5)                                    |
| `kind`                     | enum `plan_question_kind` | `technical`, `behavioural` (Req 8.1) [S6]                                           |
| `ai_question`, `ai_why`    | text null                 | What the model wrote. Never overwritten by a person                                 |
| `ai_key_points`            | jsonb null                | `KeyPoint[]`, 3 to 4 after validation                                               |
| `question`, `why`          | text                      | The value shown. Equals the AI value until a person edits it                        |
| `key_points`               | jsonb                     | Shown value, `KeyPoint[]` (empty means "Key points unavailable")                    |
| `target_type`, `target_id` | enum + uuid               | `requirement` or `competency`, with its ID (Req 8.4). Checked in the service        |
| `sources`                  | jsonb                     | `SourceRef[]`, at least one (check `jsonb_array_length(sources) >= 1`)              |
| `priority`                 | smallint                  | 1 to 3                                                                              |
| `pinned`                   | boolean                   | Set only by a person (Req 7.7)                                                      |
| `edited_by`, `edited_at`   | uuid null, timestamptz    | Set when a person changes `question`, `why` or `key_points`                         |
| `deleted_at`               | timestamptz null          | Soft delete (Req 7.6)                                                               |
| `normalised_text`          | text                      | `normalise(question)`, computed by the service or workflow (`@ii/ai/safety`)        |
| `created_at`               | timestamptz               |                                                                                     |

Labels are derived: "AI draft" (`origin = ai`, `edited_at is null`), "Edited" (`edited_at` set), "Human", "Template", "Seeded" (Req 7.2).

**Carry-over and asked marks** [A11]. Until spec 06 exists, carry-over (Req 4.9) lists the non-deleted items of the latest earlier, non-cancelled plan of the same application, labelled "not marked asked". Once spec 06's tables exist, the same query drops the items for which a spec 06 `suggested_questions` row has `plan_item_id = item.id` and `status = 'asked'`, in a session of that earlier interview. The repository function `carryOverItems(scope, applicationId, beforeInterviewId)` holds both forms; spec 06 switches it, not the design.

### Row-level security and grants [B1]

- RLS enabled on all five tables with the same `<table>_isolation` policy loop as `0006` (`workspace_id = app.current_workspace_id()`, `USING` and `WITH CHECK`). No second policy, no user-based policy: RLS is workspace isolation only, so worker runs (no user) read and write plans of their workspace.
- Grants for the app role: `interview_round_types` select, insert, update; `interviews` select, insert, update, delete; `interview_participants` select, insert, delete; `interview_plans` select, insert, update; `interview_plan_items` select, insert, update (deletes are soft; rows go only by cascade).

### Visibility in services and repositories (D2, D3, Req 3.1) [B1, B2, S9]

One helper, `apps/web/src/server/services/interview-access.ts`:

```ts
type InterviewViewer =
  | { kind: "all" } // owner, recruiter
  | { kind: "participant"; userId: string } // isLimitedToAssignedInterviews(role)
  | { kind: "roles"; roleIds: string[] }; // isLimitedToAssignedRoles(role), from visibleRoleIds

interviewViewer(scope, role): Promise<InterviewViewer>
requireInterview(scope, role, interviewId): Promise<{ interview; canReadPlan: boolean }> // 404 if not visible
```

- `canReadPlan` is true for owners and recruiters, and for a participant whose current role is `interviewer`, `recruiter` or `owner`. Hiring managers get `false` even if a participant row exists (D2).
- Repository list and get functions for interviews take the `InterviewViewer` and filter in SQL (participant join, or the application's `job_role_id` in `roleIds`), as spec 04's functions take `RoleVisibility`. Plan content functions are only called after `requireInterview(...).canReadPlan`; the plan routes return `{ planVisible: false }` otherwise.
- Coverage-only analyses (`GET …/applications/[id]/cv-analysis`) are readable by owners and recruiters, and by interviewers assigned to a non-cancelled interview of that application; hiring managers get `{ visible: false }`.
- The worker (`interview.prep`, `interview.cv_analysis`) runs with the workspace scope and no user; it reads through the same repositories without a viewer filter. Integration tests cover each case (Req 14.2).

### Deletion cascade (Req 12.3) [B5]

`candidates → applications → interviews → participants, plans → plan items` all cascade through the composite FKs. Prep runs aren't linked by FK and their `graph_checkpoints` hold CV facts, coverage and question text (failed runs keep them for resume). So:

- `removeCandidate` (`services/candidates.ts`) also collects the candidate's application IDs and calls `deleteWorkflowRunsForInput(scope, "applicationId", applicationIds)` in the same transaction, before `deleteCandidate`, next to the existing `documentId` call. Both prep workflows carry `applicationId` in their input, so this removes `interview.prep` and `interview.cv_analysis` runs and, by FK cascade, their checkpoints and writes. Ledger rows stay with the run link cleared, as today.
- `removeInterview` (status `scheduled` or `cancelled`) calls `deleteWorkflowRunsForInput(scope, "interviewId", [interviewId])` before deleting the row. Spec 06 adds its live-session check and live-run deletion to the same function.
- No application-delete service exists; one added later must do the same with `"applicationId"`.
- An integration test deletes a candidate with a failed prep run (checkpoints retained) and asserts that no `workflow_runs`, `graph_checkpoints` or `graph_writes` row for their applications survives (Req 14.2).

## API

All routes use `withApi` with exactly one permission [S9], Zod `params`, `query` and `body`, under `/api/v1/workspaces/[workspaceId]/`. Handlers call services, services call repositories that take a `Scope`. Errors are `DomainError`s with a code, mapped to HTTP by the existing handler. Every route is in the tenant-isolation suite (Req 1.4). IDs in bodies (user, application) are checked inside the scope, so a foreign ID gives 404.

| Method and path                                        | Permission          | Body (Zod, strict)                                                                                                                                                    | Success                                                                        | Errors                                                                                                           |
| ------------------------------------------------------ | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------- |
| `GET /interviews`                                      | `interviews.read`   | query: `status?`, `roleId?`, `from?`, `to?`, `cursor?`                                                                                                                | 200 `{ items, nextCursor }`                                                    | 400                                                                                                              |
| `POST /interviews`                                     | `interviews.manage` | `ScheduleInterview`: `applicationId`, `roundType`, `scheduledAt`, `plannedDurationMin?`, `interviewerIds[1..8]`, `note?`, `plan?: { questionCount, mixTechnicalPct }` | 201 `{ interview, prepStatus }`                                                | 404, 409 `APPLICATION_CLOSED`, 409 `NO_PUBLISHED_RUBRIC`, 400 `VALIDATION`                                       |
| `GET /interviews/[interviewId]`                        | `interviews.read`   | -                                                                                                                                                                     | 200 `{ interview, planVisible, context }` (Req 15.1)                           | 404                                                                                                              |
| `PATCH /interviews/[interviewId]`                      | `interviews.manage` | `UpdateInterview`: any of `roundType`, `scheduledAt`, `plannedDurationMin`, `interviewerIds`, `note`; `rubricVersionId` is an unknown field                           | 200 `{ interview }`                                                            | 404, 409 `INTERVIEW_STARTED`, 409 `INTERVIEW_CANCELLED`, 400                                                     |
| `POST /interviews/[interviewId]/cancel`                | `interviews.manage` | `{}`                                                                                                                                                                  | 200                                                                            | 404, 409 `INTERVIEW_STARTED`, 409 `INTERVIEW_CANCELLED`                                                          |
| `DELETE /interviews/[interviewId]`                     | `interviews.manage` | -                                                                                                                                                                     | 204                                                                            | 404, 409 `INTERVIEW_STARTED`                                                                                     |
| `GET /interviews/[interviewId]/plan`                   | `interviews.read`   | -                                                                                                                                                                     | 200 `{ plan, items, prepStatus }` or `{ planVisible: false }`                  | 404                                                                                                              |
| `GET /interviews/[interviewId]/cv`                     | `interviews.read`   | -                                                                                                                                                                     | 200 `{ text, facts: [{ id, charStart, charEnd }], profileVersion }` (Req 15.2) | 404 (also when `canReadPlan` is false), 409 `NO_PROFILE`                                                         |
| `POST /interviews/[interviewId]/plan/generate`         | `plans.edit`        | `GeneratePlan`: `mode: 'generate' \| 'more' \| 'regenerate'`, `questionCount?`, `mixTechnicalPct?`, `add?` (1–10, default 3, `more` only)                             | 202 `{ prepStatus, runId }`                                                    | 404, 409 `PLAN_BUSY`, 409 `PLAN_LIMIT_REACHED`, 503 `AI_NOT_CONFIGURED`, 429 `AI_BUDGET_EXCEEDED`, 429 `AI_BUSY` |
| `POST /interviews/[interviewId]/plan/templates`        | `plans.edit`        | `{ revision }`                                                                                                                                                        | 201 `{ items, revision }`                                                      | 404, 409 `PLAN_STALE`, 409 `PLAN_LIMIT_REACHED`                                                                  |
| `PATCH /interviews/[interviewId]/plan/items/[itemId]`  | `plans.edit`        | `EditPlanItem`: `revision`, any of `question`, `why`, `keyPoints`, `pinned`, `kind`                                                                                   | 200 `{ item, revision }`                                                       | 404, 409 `PLAN_STALE` (with the current plan), 422 `BLOCKED_CONTENT`, 400                                        |
| `POST /interviews/[interviewId]/plan/items`            | `plans.edit`        | `AddPlanItem`: `revision`, `question`, `kind`, `targetType`, `targetId`, `keyPoints?`                                                                                 | 201 `{ item, revision }`                                                       | 404, 409 `PLAN_STALE`, 409 `PLAN_LIMIT_REACHED`, 422 `BLOCKED_CONTENT`                                           |
| `DELETE /interviews/[interviewId]/plan/items/[itemId]` | `plans.edit`        | query: `revision`                                                                                                                                                     | 200 `{ revision }` (soft delete)                                               | 404, 409 `PLAN_STALE`                                                                                            |
| `PUT /interviews/[interviewId]/plan/order`             | `plans.edit`        | `{ revision, itemIds[] }` (exactly the live item IDs)                                                                                                                 | 200 `{ revision }`                                                             | 404, 409 `PLAN_STALE`, 400                                                                                       |
| `POST /applications/[applicationId]/cv-analysis`       | `interviews.manage` | `{}`                                                                                                                                                                  | 202 `{ prepStatus, runId }`                                                    | 404, 409 `NO_PROFILE`, 409 `PLAN_BUSY`, 503 `AI_NOT_CONFIGURED`, 429 `AI_BUDGET_EXCEEDED`, 429 `AI_BUSY`         |
| `GET /applications/[applicationId]/cv-analysis`        | `interviews.read`   | -                                                                                                                                                                     | 200 `{ coverage, generatedAt, prepStatus }` or `{ visible: false }`            | 404                                                                                                              |

`context` (Req 15.1, D9) [B2] holds `candidateName`, `roleTitle`, `requirements: [{ id, text, priority }]` and `competencies: [{ id, name, description, anchors }]` of the interview's rubric version. Source chips open a drawer from `context`, from `GET …/cv` and from the plan items, so no chip needs the Candidates or Roles API.

Rules shared by the routes:

- **Scope.** Interviewers reading or writing an interview not assigned to them get 404, not 403 (Req 1.3). Hiring managers get 200 with `planVisible: false` on the interview and no content on plan routes (Req 3.3). Interviewers keep no access to candidate and role routes (Req 15.3).
- **Permission map** (task 1.1): owner and recruiter hold `interviews.read`, `interviews.manage`, `plans.edit`; interviewer holds `interviews.read` and `plans.edit`; hiring manager holds `interviews.read` only. Row scoping is in the services (`interviewViewer`), with `isLimitedToAssignedInterviews` beside `isLimitedToAssignedRoles` (Req 1.6).
- **Validation.** `z.strictObject`. `questionCount` integer 3 to 20; `mixTechnicalPct` a multiple of 10 from 0 to 100; `plannedDurationMin` 10 to 240; `note` at most 1,000 characters; `question` at most 30 words; key points per `KeyPoint`.
- **Safety on human text** [S4]. Item `PATCH` and `POST` run `checkBlocklist(text, "question")` from `@ii/ai/safety` on the question, why and each key point. Blocked text returns 422 `BLOCKED_CONTENT` with "This question touches a topic we don't allow in interviews." (no category, no echo). The classifier is not called in the web app (Req 6.6).
- **Templates** [S5]. `POST …/plan/templates` builds questions with `buildTemplateQuestions` from `@ii/ai/prep`: one per uncovered must-have requirement (from stored coverage, or all must-haves when there is none) and one per `profile.claims` fact with a CV span. Fixed wording, stored text cut to the 30-word limit, `checkBlocklist(text, "report")` on each, merged with `mergePlanItems` in `more` mode so nothing repeats (Req 8.5).
- **Starting runs** [B4]. `POST /interviews` inserts the interview, participants and the plan row (revision 1, defaults or `plan`), locks the rubric version, and, when `aiEnabled()`, enqueues `interview.prep.start` `{ workspaceId, interviewId }` with `enqueue(scope, …)` in the same transaction (the `cv.parse` pattern). With AI off it enqueues nothing and returns `prepStatus: 'none'` (Req 13.1). `generate` and `cv-analysis` follow `rubric.draft`: check visibility, then `aiEnabled()`, then `latestWorkflowRunFor` (queued or running → 409 `PLAN_BUSY`), then `getWorkflowStarter().start(...)` with `idempotencyKey: "interview.prep:${interviewId}:${requestId}"` (or `interview.cv_analysis:${applicationId}:${requestId}`), errors through `mapAiStartError`. The request ID makes each click a new run, so a failed run never blocks a retry. The service writes nothing the run depends on: the mode, count and mix travel in the run input, and `persist` stores them.
- **Audit** (IDs and counts only): `interview.scheduled`, `interview.updated`, `interview.cancelled`, `interview.deleted`, `interview.cv_viewed`, `plan.generation_requested` (mode, run ID), `plan.generated` (item and dropped counts, written by `persist`), `plan.edited` (counts of edited, added, deleted, pinned), `cv_analysis.requested`.
- **Error codes** added to `ErrorCode` in `packages/shared/src/errors.ts` (UPPER_SNAKE, like `RUBRIC_LOCKED`): `APPLICATION_CLOSED`, `NO_PUBLISHED_RUBRIC`, `INTERVIEW_STARTED`, `INTERVIEW_CANCELLED`, `PLAN_STALE`, `PLAN_BUSY`, `PLAN_LIMIT_REACHED`, `BLOCKED_CONTENT`, `NO_PROFILE`. Existing `AI_NOT_CONFIGURED`, `AI_BUDGET_EXCEEDED`, `AI_BUSY`, `NOT_FOUND`, `VALIDATION`, `FORBIDDEN` are reused. HTTP: 409 for the conflicts, 422 for `BLOCKED_CONTENT`. Each code has one safe, actionable message.

## Prep workflows

### Specs and start paths [B4]

Registered in `WORKFLOW_SPECS` (`packages/ai/src/workflows/specs.ts`) next to `rubric.draft` and `cv.parse`. Input is IDs and settings only, no content (Req 13.2):

```ts
"interview.prep": {
  type: "interview.prep",
  input: z.strictObject({
    interviewId: z.uuid(),
    applicationId: z.uuid(), // lets candidate deletion find the run (deleteWorkflowRunsForInput)
    mode: z.enum(["generate", "more", "regenerate"]),
    questionCount: z.int().min(3).max(20), // target live questions after this run
    mixTechnicalPct: z.int().min(0).max(100).multipleOf(10),
  }),
  budgetUsd: 0.3,
  maxConcurrency: 2,
},
"interview.cv_analysis": {
  type: "interview.cv_analysis",
  input: z.strictObject({ applicationId: z.uuid() }),
  budgetUsd: 0.1,
  maxConcurrency: 2,
},
```

- **On scheduling:** the `interview.prep.start` job (`JOBS.interviewPrepStart`, payload `InterviewJobPayload { workspaceId, interviewId }`, queue options like `cv.parse`) is handled by `processInterviewPrepStart` in `apps/worker/src/jobs/ai.ts`, a copy of `processCvParse`: it reads the interview and plan, skips if the interview is no longer `scheduled` or the plan already has a persisted generation, and calls `runner.start(system(workspaceId), "interview.prep", { interviewId, applicationId, mode: "generate", questionCount, mixTechnicalPct }, { idempotencyKey: "interview.prep:${interviewId}:scheduled" })`. Busy before the last attempt → rethrow (pg-boss backoff). Budget refused, or busy on the last attempt → sets `start_error_code` and `start_error_at` on the plan; a later successful start clears them. The generic `ai.workflow.run` job executes the run unchanged.
- **From the web app:** `POST …/plan/generate` and `POST …/cv-analysis` start through `@ii/ai/start` as above. For `more`, the service computes `questionCount = live + add` and refuses with `PLAN_LIMIT_REACHED` above 20; for `generate` and `regenerate` it uses the body or the stored values.

`interviewPrepWorkflow({ executor, safety, loadPolicy })` and `cvAnalysisWorkflow({ executor, safety })` live in `packages/ai/src/workflows/interview-prep.ts` and are added to the `workflows` list in `createAiRuntime` (`runtime.ts`). Like the existing workflows they are LangGraph `StateGraph`s whose `build(runtime, checkpointer)` compiles with the runner's `RlsCheckpointSaver` (`thread_id = run.id`), so a restart resumes at the last finished node and doesn't repeat finished model calls.

### Status: `PrepStatus` derived from the run [B4, A10]

There is no status column, so nothing can be left stuck. `toPrepView(plan, run)` in `apps/web/src/server/services/plans.ts` (built in `services/prep-status.ts`, which `plans.ts` imports; task 6), with `run = latestWorkflowRunFor(scope, "interview.prep", "interviewId", id)` (or `"interview.cv_analysis"`, `"applicationId"` for an analysis), works like `toDraftView`:

| Condition (first match)                                                                                               | `PrepStatus`           |
| --------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| run `queued`                                                                                                          | `queued`               |
| run `running` or `awaiting_human`                                                                                     | `running`              |
| the newest of (run `failed` or `cancelled`, created after `generated_at`) and (`start_error_at` after `generated_at`) | `failed` with its code |
| `generated_at` set, or the plan has live items                                                                        | `ready`                |
| otherwise                                                                                                             | `none`                 |

A failed run (including one dead-lettered by `ai.workflow.run.failed`) shows `failed` until the next successful persist; the earlier plan stays unchanged, and a new click starts a new run. Spec 06's desktop list and briefing read these same values ("No plan yet" for `none` with no items).

### Nodes (`interview.prep`)

| #   | Node              | Kind              | What it does                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| --- | ----------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `load`            | code              | Through tenant-scoped repository functions taking the workflow's `Scope`: plan row and live items, requirements (ID, text, priority), the interview's rubric version and competencies with anchors, the latest `candidate_profiles` row (facts and spans), the CV text for quote checks, carry-over candidates (`carryOverItems`), and the planning policy from `loadPolicy` (Req 16). Facts that `checkBlocklist(text, "report")` flags are removed here (Req 6.4). No profile: sets `noProfile` and skips node 2 (Req 4.4). |
| 2   | `coverage_claims` | agent             | One call to `interviews.coverage_analyst`: coverage per requirement, and claims chosen as `{ factId, reason }` from the facts with a CV span. Skipped when `noProfile`, and in `more` mode when the plan's `profile_id` is still the latest profile (stored coverage and claims are reused).                                                                                                                                                                                                                                  |
| 3   | `carry_over`      | code              | Builds carry-over items (Req 4.9). No model.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 4   | `questions`       | agent             | One call to `interviews.question_writer` for the number still needed (`questionCount` minus kept live items), with the technical share, coverage, gaps, claims, requirement and competency text, the policy rules, and the existing question texts to avoid. Each question has a `kind`.                                                                                                                                                                                                                                      |
| 5   | `answer_guide`    | agent             | One call to `interviews.answer_guide`: 3 to 4 key points per question, sources limited to the question's target requirement or competency anchor.                                                                                                                                                                                                                                                                                                                                                                             |
| 6   | `validate`        | code              | Source validation, length limits, dedupe, ordering, target checks, mix check (below).                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 7   | `safety`          | code + classifier | `SafetyFilter` on every question, why, key point and claim reason. Blocked items are dropped and counted.                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 8   | `repair`          | conditional       | If too few valid questions remain, or the split is off by more than one, and no repair has run: one constrained call to `question_writer` in repair mode (failure codes only, no content), then back to `validate`.                                                                                                                                                                                                                                                                                                           |
| 9   | `template`        | code              | When the classifier failed (fail closed) or nothing else produced questions: `buildTemplateQuestions` (Req 8.5), every template through `checkBlocklist(text, "report")`.                                                                                                                                                                                                                                                                                                                                                     |
| 10  | `persist`         | code              | One transaction through `runtime.withScope`: lock the plan row; if `generation.workflowRunId` already equals this run, exit (idempotent retry); merge items with `mergePlanItems`; write coverage, claims, gaps, carry-over, `profile_id`, `question_count`, `mix_technical_pct`, `generation`, `generated_at`; bump `revision`; audit `plan.generated` with counts.                                                                                                                                                          |

`interview.cv_analysis` runs `load` (application, role, the role's latest published rubric version or none, profile), `coverage_claims`, `validate`, `safety` (claim reasons) and a `persist` that upserts the application's analysis plan (`interview_id` null) with coverage, claims and gaps only. It never schedules, never asks for questions and never changes a stage (Req 4.10, 11.2). The route refuses with `NO_PROFILE` when there is no profile; if the profile disappeared before the run, the run fails with `PREP_NO_PROFILE`.

Failure: a `WorkflowError(code)` ends the run with that code (codes match `/^[A-Z][A-Z0-9_]{2,40}$/`); the runner sets `workflow_runs.status = failed` and `error_code`, and `toPrepView` shows it (Req 4.7). Codes: `PREP_NO_INPUT` (role without requirements and no rubric competencies), `PREP_NO_PROFILE`, `PREP_INVALID_OUTPUT`, `PREP_TIMEOUT`, and `AI_BUDGET_EXCEEDED` (raised by the gateway before a call). A classifier outage is not a failure: it routes to `template`.

Idempotency (Req 4.6): the run's idempotency key makes a retried start return the same run; checkpoints make a retried run resume; `persist` checks `generation.workflowRunId`; and the merge rule drops any incoming question whose `normalised_text` already exists in the plan, deleted ones included.

### Merge rule ("Generate more", "Regenerate", templates) [S6]

A pure function `mergePlanItems(existing, incoming, { mode, questionCount, limit: 20 })` in `packages/ai/src/workflows/interview-prep-merge.ts`, exported through `@ii/ai/prep` so the web app's template route uses the same rule. It has one home:

- Keep every existing item that is pinned, edited, `origin` `human`, `template` or `seed`, or soft-deleted. In `more` mode keep all existing AI items too.
- `regenerate` replaces only AI items that are neither pinned nor edited.
- Drop an incoming item whose `normalised_text` equals an existing item (deleted included), or whose `(target_id, first source)` pair already has `MAX_PER_TARGET` (3) live items; template questions pass `maxPerTarget: 1`, so they only fill targets nobody has asked about.
- Add incoming items until live questions reach `questionCount`, never above 20; must-have targets first.
- Never set `pinned`, never alter a human value, never delete a row (Req 7.7).

### Sources and grounding (node 6)

Allowed kinds for plan items: `cv`, `requirement`, `competency`, `plan_item`, `previous_report` (spec.md §9 `SourceRef`; the shared schema above).

1. `requirement` and `competency` IDs must exist in the sets loaded at node 1 for this workspace, role and rubric version. A `competency` source with `anchorLevel` needs that anchor on the competency. Others are dropped (`UNKNOWN_ID`).
2. `cv` sources: `factId` must exist in the profile read at node 1 (`profileFactLookup`) and have a CV span; the quote must be found in the CV text with `locateQuote(cvText, quote)`, which returns `{ start, end, quote }`; code stores `charStart`, `charEnd` and the located quote cut to 400 characters, so the UI opens the CV at the right place (Req 5.4). Where a quote is checked against stored fact text, `checkGrounding` with kind `cv` is used, as in `cv-parse.ts`. No match: `QUOTE_NOT_FOUND`.
3. Claims: `factId` must be a profile fact with a CV span; the source is built by code from the fact, not from model text [S5].
4. `plan_item` IDs must belong to an earlier, non-cancelled plan of the same application. `previous_report` sources are dropped until reports exist (`UNKNOWN_ID`).
5. An item with no valid source is dropped (`NO_SOURCE`). Exception: a coverage entry of level `none` keeps its `requirement` source and its note is replaced by "Insufficient evidence in the CV" (Req 5.2).
6. Key points: `KeyPoint` schema, at most 25 words, sources limited to the question's target requirement or target competency (anchor). Fewer than 3 valid points leaves `key_points = []` and the UI shows "Key points unavailable" (Req 9.2).
7. Word limits: 30 for a question, 20 for a why or claim reason, 25 for a key point, 40 for a coverage note (`TOO_LONG`). Duplicates: `DUPLICATE`.
8. Mix: the technical count must be within one of `round(questionCount × mixTechnicalPct / 100)` among new questions plus kept live ones; otherwise one repair, then `generation.mixOff = true` (no content) [S6].

### Safety

- Node 7 uses `SafetyFilter` (`safety/classifier.ts`: agent `safety.classifier` v2, prompt `safety.classify` v2; v3 since the ADR-029 update of 26 Nov 2026). The deterministic blocklist (`checkBlocklist`, context `question`) runs first, then the classifier. Fail closed: if the classifier fails or times out, **all model-written** questions, key points and claims of the run are dropped and the graph goes to `template` (Req 6.2). Templates use fixed wording and stored text, so they carry no model text, and each passes `checkBlocklist(text, "report")`, the context `cv-parse.ts` uses for CV statements [S5].
- Protected facts: node 1 drops facts that `checkBlocklist(text, "report")` flags, before any agent sees them (Req 6.4). The `question` rules are written for questions addressed to "you", so they are not used on CV text.
- Untrusted input [nit]: CV text and profile facts reach prompts only as variables declared `untrusted` in the prompt front matter (`cv_text=cv`, `profile_facts=cv`, as in `cv.parse/v1.md`), and earlier-round question text written by people as `earlier_questions=document`, so `wrapUntrusted` wraps each in a `<data>` block. The injection fixture asserts the plan does not change (Req 6.5).
- The output schemas have no field for a rating, score, verdict, ranking or comparison, so the model cannot return one.

### Company policy (Req 16) [S7]

`loadPolicy(scope, roleId)` returns `{ version, mustHaves, rules } | null`. Until spec 03 builds `hiring_policies`, the default loader returns `null` and must-haves come from `job_requirements.priority = 'must'` (Req 16.3). Spec 03's task wires the real loader (role-level policy first, then workspace). Node 1 passes the rules to `question_writer` in the stable prefix, under a "Company rules" heading as the workspace's own instructions, separate from the `<data>` blocks; the fixed system policy and the output validation still bound what they can do (Req 16.2). `generation.policyVersion` stores the version or `null` (Req 16.4). Workflow tests inject a fake loader.

> **Later change (18 Nov 2026):** spec 03 task 3.4 wired the real loader. `dbPolicyLoader` reads the effective policy and is the default for both `interviewPrepWorkflow` and `cvAnalysisWorkflow` (which also takes `loadPolicy` now). It returns `null` while no policy is saved. `policyVersion` accepts the effective `"<workspace>.<role>"` string (spec 03 D5) as well as a number. Tests use `noPolicy` or a fake loader.

## Agent registry entries

Defined in `packages/ai/src/workflows/interview-prep.ts` as `AgentDefinition` objects and added to `new AgentRegistry([...], { prompts, tools })` in `createAiRuntime`. The registry validates at worker start, so a bad entry stops the worker (spec 02 Req 4.2).

| Agent id (v1)                 | Description                                           | Tier       | Prompt id and file                                                               | Input schema                                                                          | Output schema (Zod)                                                                          | `maxIterations` | Budget (in / out tokens, USD) | Timeout | `retry.maxAttempts` |
| ----------------------------- | ----------------------------------------------------- | ---------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------- | ----------------------------- | ------- | ------------------- |
| `interviews.coverage_analyst` | CV coverage per requirement and claims to verify      | `balanced` | `interview.prep.coverage`, `packages/ai/prompts/interview.prep.coverage/v1.md`   | `{ requirements, profileFacts }`                                                      | `{ coverage: [{ requirementId, level, note, sources }], claims: [{ factId, reason }] }`      | 1               | 12,000 / 2,000, 0.10          | 60 s    | 2                   |
| `interviews.question_writer`  | Interview questions with a why, target and kind       | `balanced` | `interview.prep.questions`, `packages/ai/prompts/interview.prep.questions/v1.md` | `{ needed, mixTechnicalPct, coverage, gaps, claims, targets, rules, avoid, repair? }` | `{ questions: [{ question, why, kind, targetType, targetId, priority, sources }] }` (max 20) | 1               | 10,000 / 2,500, 0.10          | 60 s    | 2                   |
| `interviews.answer_guide`     | "What a good answer includes" key points per question | `fast`     | `interview.prep.guide`, `packages/ai/prompts/interview.prep.guide/v1.md`         | `{ questions: [{ index, text, target, anchors }] }`                                   | `{ guides: [{ questionIndex, keyPoints: KeyPoint[] }] }`                                     | 1               | 8,000 / 2,500, 0.05           | 45 s    | 2                   |

> **Later changes:** after the live eval run (task 12.4, 19 Nov 2026) the question writer uses `packages/ai/prompts/interview.prep.questions/v2.md`; the other two prompts are still v1. Since ADR-029 (19 Nov) every call also gets the role's interview language. Since ADR-035 (29 Nov) these worker calls can run on the flex tier (`LLM_BACKGROUND_SERVICE_TIER`), with an explicit prompt-cache point after the instructions; tiers and budgets are unchanged.

Notes:

- `tools: []` and `permissions: []` for all three. No tools: node 1 loads all context with tenant-scoped code, so tenant scope never depends on a model's tool choice. No permissions: runs started by the scheduling job have no user (`role` is `null`), and the web routes have already checked `plans.edit` or `interviews.manage` before starting.
- Tiers are names resolved by the model router from env. The model per tier is an open product decision and is not set here.
- Each prompt file starts with front matter (`id`, `version`, `description`, `untrusted`) like `cv.parse/v1.md`. Stable instructions and company rules come first and variable data last, for prompt caching.
- `retry.maxAttempts >= 1` is required by the registry; 2 means one retry for errors that can recover (spec 02).
- The workflow budgets are the 0.3 USD and 0.1 USD in `WORKFLOW_SPECS`. The gateway checks before each call. Every call goes through the AI gateway; the OpenAI SDK is imported nowhere else (Req 13.4).
- Context per agent: coverage gets requirement texts and profile facts, not the whole CV; the writer gets the coverage result, requirement texts, competency names and anchors and the rules; the guide gets the questions with their target's text and anchors only.

## Light entries for the web app (Req 13.4) [S4]

`packages/ai/package.json` gains two exports next to `./start`:

- `"./safety": "./src/safety/light.ts"`: re-exports `checkBlocklist`, `normalise` (`safety/blocklist.ts`) and `locateQuote` (`safety/locate.ts`). Both files import nothing.
- `"./prep": "./src/prep.ts"`: re-exports `mergePlanItems` and `buildTemplateQuestions` (`workflows/interview-prep-merge.ts`, `workflows/interview-prep-templates.ts`), which import only `../safety/blocklist` and `@ii/validation`.

A unit test imports both entries with `openai` and `@langchain/langgraph` mocked to throw, so a later import that pulls them in fails the build. `normalised_text` is computed where items are written (web service and workflow `persist`) with the same `normalise`; nothing in `packages/database` depends on `@ii/ai`.

## UI wiring [S2]

Rules from `ui.md`: keep the existing design and components (`Panel`, `Pill`, buttons, portal drawers and modals), read data in server components, call the API from client components with Zod-checked responses, leave no sample data, work at 1440 px and 390 px. UI tasks (9, 11) are built before and after the workflow task (10), so the manual path ships first.

| Screen and file                                                                                                        | Real data                                                                | Mapping and states                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ---------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Interviews board: `components/app/interview-board.tsx`                                                                 | Interviews passed as props from the page (no `INTERVIEWS` import)        | Three tabs as built (Upcoming, Awaiting review, Completed) with `toBoardStatus`; `cancelled` hidden (Req 10.2). Row: time and day in the viewer's locale from `scheduledAt`, planned duration, round label, role, interviewers (or "No interviewer assigned", Req 2.9), prep status pill; mode hidden until spec 06. "Briefing" links to `interviews/[interviewId]`; "Start" disabled with "Available in the desktop app" (Req 10.8). The "Coverage" pill and "Review" link render only when a row has them (spec 06 and spec 03).                     |
| Interviews page: `app/[workspace]/interviews/page.tsx`                                                                 | `listInterviews` service for the viewer; round types                     | Stats Today, This week, To review from real rows (`:59-77`). "Next up" panel (`:81-127`): the viewer's next visible `scheduled` interview; claims to verify and gaps from its plan only when `canReadPlan`, else "The plan is for interviewers"; empty state when none. `ScheduleWidget` (`:37`): `kinds` from the workspace round types (including Behavioural), items from real rows. The "Candidate notice: Sent with the invitation" tile (`:134`) is removed (Req 10.8); spec 06 adds the real notice state. "Schedule interview" button.         |
| Dashboard: `app/[workspace]/page.tsx`                                                                                  | Same service                                                             | `ScheduleWidget` items (`:42`) and the to-review count (`:39`) from real rows; the "Briefing ready" to-do meta (`:73`) from `PrepStatus`. The page's other demo imports (`CANDIDATES`, `REPORTS`, `ROLES`) belong to other specs and stay, so the demo file isn't deleted here; `INTERVIEWS` is deleted once its last import is gone (Req 10.7).                                                                                                                                                                                                       |
| Candidate profile: `candidates/[candidateId]/page.tsx`                                                                 | Interviews of the candidate's visible applications; coverage             | "Next interview" (`:182-183`) from the next `scheduled` interview; the "Interviews" panel (`:371`, today "No interviews scheduled.") lists every interview including `cancelled`, with round, time, status and interviewers; "Schedule interview" per application; the "CV vs requirements" panel (`:346`) per Req 11.                                                                                                                                                                                                                                 |
| Candidate drawer: `components/app/candidates-table.tsx`                                                                | Same                                                                     | "Next interview" (`:676-682`) and "Schedule interview" (Req 10.3, 10.7).                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Schedule dialog (new portal modal)                                                                                     | Open applications, members who can interview, round types with durations | Opened from the board, the candidate drawer and the profile (Req 10.3). Planned duration prefilled from the round type. Field errors from `VALIDATION`. `NO_PUBLISHED_RUBRIC` shows "Publish a rubric for this role first"; `APPLICATION_CLOSED` a plain message.                                                                                                                                                                                                                                                                                      |
| Interview prep page (new route `interviews/[interviewId]/page.tsx`; spec 06 adds its session section to the same page) | `GET /interviews/[id]`, `GET …/plan`                                     | Header with candidate, role, round, time, planned duration, interviewers, rubric version. "Start live session" disabled with "Available in the desktop app" (Req 10.4). Plan form (count, mix) and buttons. States: loading; `queued` or `running` (polls every 3 s until `ready` or `failed`); `failed` (safe message plus manual path); `none` (manual path and "Add template questions"); no profile ("No CV analysis"); permission denied; hiring manager ("The plan is for interviewers"); AI off (buttons disabled with "AI is not configured"). |
| Plan view (client component in the prep page)                                                                          | Plan and items                                                           | Sections: CV coverage (`strong`, `partial`, "No evidence in the CV", always with a text label), claims to verify, gaps, questions, carry-over. Each question: text, why, kind, target, source chips, key points collapsed, labels "AI draft" / "Edited" / "Human" / "Template" / "Seeded", pin, edit, delete, move up and down (keyboard reorder). Revision sent with every write; `PLAN_STALE` reloads the plan with a notice. "Generate more" (number to add) disabled at 20 with a reason. "Regenerate plan" asks for confirmation in a modal.      |
| Source drawer (portal)                                                                                                 | `context`, `GET …/cv`, plan items                                        | `cv`: the CV text at the stored span, highlighted. `requirement`: requirement text and priority. `competency`: name, description, and the cited anchor. `plan_item`: scrolls to the carry-over item. No link to the Candidates or Roles screens for interviewers (Req 5.4, 15).                                                                                                                                                                                                                                                                        |
| Candidate "CV vs requirements" panel (spec 04 candidate components)                                                    | `GET /applications/[id]/cv-analysis`                                     | Replaces "Not analysed yet" once an analysis or plan exists. Per requirement: level with source chips, labelled "AI generated". No score, percentage, ranking, sort or filter (Req 11.3, 11.5). Hiring manager: "For interviewers". "Analyse CV against this role" for `interviews.manage`, disabled when AI is off.                                                                                                                                                                                                                                   |

Dates are sent as ISO UTC strings and formatted in the browser locale. Storage keys never reach the client.

## Error handling summary

| Situation                                | Code (HTTP)                                         | User sees                                                     |
| ---------------------------------------- | --------------------------------------------------- | ------------------------------------------------------------- |
| No access, other workspace, not assigned | `NOT_FOUND` (404)                                   | The not-found state                                           |
| Missing permission                       | `FORBIDDEN` (403)                                   | Permission-denied state                                       |
| Application stage isn't active           | `APPLICATION_CLOSED` (409)                          | "This application is closed. Interviews can't be scheduled."  |
| Role without a published rubric          | `NO_PUBLISHED_RUBRIC` (409)                         | "Publish a rubric for this role first."                       |
| Interview already started                | `INTERVIEW_STARTED` (409)                           | "This interview has started and can't be changed here."       |
| Interview cancelled                      | `INTERVIEW_CANCELLED` (409)                         | "This interview was cancelled. Schedule a new one."           |
| Stale plan save                          | `PLAN_STALE` (409)                                  | "The plan changed. Showing the latest version."               |
| A run is already queued or running       | `PLAN_BUSY` (409)                                   | "A plan is being generated."                                  |
| At 20 questions                          | `PLAN_LIMIT_REACHED` (409)                          | Button disabled with the reason                               |
| Blocked question text                    | `BLOCKED_CONTENT` (422)                             | "This question touches a topic we don't allow in interviews." |
| No parsed profile                        | `NO_PROFILE` (409)                                  | "No CV analysis"                                              |
| AI off                                   | `AI_NOT_CONFIGURED` (503)                           | "AI is not configured"; manual path stays                     |
| Budget used up, queue full               | `AI_BUDGET_EXCEEDED`, `AI_BUSY` (429)               | Clear message; manual path stays                              |
| Workflow failure or refused start        | `PrepStatus` `failed` with a `PREP_*` or start code | Safe message on the plan; earlier plan unchanged              |

Messages never contain candidate content, stack traces or secrets.

## Testing strategy

- **Unit** (`pnpm test`): permission map and `isLimitedToAssignedInterviews`; Zod schemas (`SourceRef`, `KeyPoint`, count 3 to 20, mix steps, duration, note length, strict objects); scheduling rules (rubric lock, stage kind, no published rubric, cancelled is final); `toBoardStatus` (exhaustive) and `toPrepView`; source validator (every drop reason); plan validator (word limits, key point count, ordering, mix); `mergePlanItems`; `buildTemplateQuestions` (blocklist `report`); safety filter on questions and key points; the light entries load neither `openai` nor LangGraph.
- **Integration on real PostgreSQL** (`pnpm test:integration`): RLS on all five tables; plan visibility per role through the services (assigned interviewer, unassigned interviewer, hiring manager, hiring manager with a stale participant row, recruiter) and a worker run with `userId = null` that loads and persists a plan; composite FKs (application, rubric version, round type, profile, interviewer); rubric lock on create and the `interviews_guard` trigger; double assignment; cancelled is final; migration re-applies cleanly and leaves spec 04 rows unchanged; candidate delete with a failed prep run leaves no `workflow_runs`, `graph_checkpoints` or `graph_writes` row; workspace delete succeeds; one cross-workspace API test per resource type (interview, participant, plan, plan item, CV route, cv-analysis); a rolled-back schedule leaves no job.
- **Property tests (fast-check):** (1) random workspaces and interviews: each workspace lists only its own rows; (2) for random existing and incoming items, `mergePlanItems` never removes or changes pinned, edited, human or template items, never exceeds 20 live questions and never repeats a normalised text; (3) for random model output, every kept item has at least one valid source; (4) protected-topic questions, built from the blocklist categories plus random surrounding words, are always blocked.
- **Workflow tests** (fake provider and recorded fixtures): normal run with sources resolved; blocked question dropped; invalid source dropped; no profile; budget exceeded; repair attempt; retry gives no duplicates; "Generate more" adds the chosen number and keeps pinned and edited items; classifier down gives templates only; a failed run leaves the earlier plan and a later run succeeds; policy loader present (rules steer questions, version recorded) and absent; CV with an injection attempt changes nothing; CV with no usable facts; role with no must-haves; fully matching CV; coverage-only analysis. The no-network test guard stays on.
- **Evaluation** per agent (`pnpm eval --fixtures`): datasets `evals/datasets/interviews.coverage_analyst/v1.jsonl`, `interviews.question_writer/v1.jsonl`, `interviews.answer_guide/v1.jsonl` and baselines `evals/baselines/<agentId>.fixtures.json`, hand-written synthetic data: share of kept items with a valid source (target 100 %), share of must-have requirements with a coverage entry, share of questions passing safety. Generation time is measured only in `--live` runs, which cost money and need the owner's approval.
- **E2E** (Playwright, `pnpm test:e2e`, `AI_DISABLED=1`) [S3]: schedule an interview; add a manual question and template questions; edit and pin a question; open the **seeded** interview (task 12.1, assigned to the seed owner) and see gaps, claims to verify and questions with source chips that open the CV span; see the coverage panel on the seeded candidate's profile; the prep page at 390 px; a hiring manager sees no plan. AI generation and the "Generate more" merge are proven by the workflow and property tests, not E2E.
- Lint, typecheck and format must pass. The final report gives exact commands and results.

## Risks and open points

| Risk or open point                                                                                                                                                                                   | Handling                                                                                                                                                                                                             |
| ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Spec 06 shapes shared contracts differently.                                                                                                                                                         | This spec owns `interview_status`, `SourceRef`, `KeyPoint`, `PrepStatus` and `toBoardStatus`; spec 06 rev 2.1 imports them (rows A1–A11 of the review). The first task that finds a difference fixes both documents. |
| Plan visibility lives in services, not RLS, so a new query could forget it.                                                                                                                          | One access helper; repository functions take an `InterviewViewer`; integration tests per role; the isolation suite covers every route.                                                                               |
| The model returns plausible but ungrounded coverage or key points.                                                                                                                                   | Sources are checked in code; no valid source means dropped; `none` coverage reads "insufficient evidence". The eval sets measure the valid-source share.                                                             |
| A job-related question still hints at a protected topic.                                                                                                                                             | Blocklist and classifier, fail closed, property test, injection fixture. Human edits pass the blocklist. Residual risk goes in the dev log.                                                                          |
| Interviewers read key points as an answer key or a verdict.                                                                                                                                          | Labelled "What a good answer includes", collapsed, never a score or verdict, not an assessment input (Req 9.3).                                                                                                      |
| "Not asked" carry-over is weak until spec 06 records asked marks.                                                                                                                                    | Labelled as such (Req 4.9); `carryOverItems` switches to spec 06's asked marks without a redesign.                                                                                                                   |
| Two interviewers edit at once, or an edit happens during generation.                                                                                                                                 | `revision` check (409 `PLAN_STALE`); `persist` merges into the latest items in one transaction and never overwrites human values; `PLAN_BUSY` blocks a second run.                                                   |
| Cost per plan.                                                                                                                                                                                       | Three small calls, tier choices, a 0.3 USD workflow budget, workspace daily and monthly limits from spec 02, manual path when exhausted. Live evals only with the owner's approval.                                  |
| `hiring_policies` arrives with spec 03.                                                                                                                                                              | Default loader returns `null`; spec 03 wires the real one; tests use a fake loader.                                                                                                                                  |
| Defaults still to confirm: round types and durations, who sees plans, question count, regenerate behaviour, rubric version choice, interviewer access, cancelled is final (D1 to D4, D6, D8 to D10). | Resolved: the owner confirmed all of them as proposed on 15 Nov 2026 (task 0); recorded in requirements.md.                                                                                                          |
