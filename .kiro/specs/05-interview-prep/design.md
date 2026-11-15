# Design: Interview Prep (Phase 2)

Requirement numbers (`Req n.m`) and decisions (`D1` to `D8`) refer to `requirements.md` in this folder. Names of existing code were checked against the repo: `packages/database/src/schema.ts` (`job_requirements`, `rubric_versions` with `locked_at`, `rubric_competencies`, `candidate_profiles`, `applications`, `workflow_runs`), `packages/database/drizzle/0001_rls_and_grants.sql` (`app.current_workspace_id()`, `app.current_user_id()`), `0006_roles_candidates_rls_and_locks.sql` (rubric lock), `packages/ai/src/workflows/` (`specs.ts`, `cv-parse.ts`, `rubric-draft.ts`, `runtime.ts`), `packages/ai/src/safety/` (`locate.ts`, `grounding.ts`, `blocklist.ts`, `classifier.ts`), `apps/web/src/server/api/with-api.ts`, `packages/shared/src/errors.ts` and `packages/validation/src/env.ts` (`aiConfigured`).

## Overview

```
Schedule (web)                         Plan (worker)                              Use
-------------------------------        ---------------------------------------    ----------------------------
POST interviews                        interview.prep workflow                    Prep page (interviewer-only)
  -> interviews + participants           load (code, tools with Scope)              plan + sources + key points
  -> lock rubric version (same tx)       -> coverage_claims (agent)                 candidate drawer coverage panel
  -> enqueue interview.prep (same tx)    -> carry_over (code)                       spec 06 reads the plan
                                         -> questions (agent)
Edit plan (web, no AI)                   -> answer_guide (agent)
  items: ai_* and human values apart     -> validate sources (code)
  revision check                         -> safety (code + classifier)
                                         -> repair once -> persist (code)
```

Principles: AI drafts, a person edits. Routing, permissions, ID checks, source checks, merging and arithmetic are code. The model does judgement only: how well the CV covers a requirement, which statements are worth probing, how to word a question, what a good answer contains.

## Data model

New migration `0012_interview_prep.sql` (the last existing one is `0011`). Drizzle definitions go in `packages/database/src/schema.ts`, next to the spec 04 tables, with the same helpers (`workspaceId()`, `timestamps`). UUID keys, UTC timestamps. Every table has `workspace_id`, RLS and composite foreign keys `(workspace_id, x_id)`, like `job_requirements`.

### `interviews`

| Column                     | Type                    | Notes                                                                                     |
| -------------------------- | ----------------------- | ----------------------------------------------------------------------------------------- |
| `id`                       | uuid PK                 |                                                                                           |
| `workspace_id`             | uuid                    | `unique (workspace_id, id)` for child FKs                                                 |
| `application_id`           | uuid                    | FK `(workspace_id, application_id)` to `applications`, on delete cascade (Req 12.3)       |
| `rubric_version_id`        | uuid                    | FK `(workspace_id, rubric_version_id)` to `rubric_versions`, restrict (Req 2.2)           |
| `round_type`               | text                    | Key into the workspace round-type configuration (D1). Checked in the service, not an enum |
| `scheduled_at`             | timestamptz             | UTC                                                                                       |
| `status`                   | enum `interview_status` | `scheduled`, `cancelled` now (Req 2.4)                                                    |
| `note`                     | text null               | At most 1,000 characters (check constraint)                                               |
| `created_by`               | uuid FK users           |                                                                                           |
| `created_at`, `updated_at` | timestamptz             | `timestamps`                                                                              |

Status alignment with spec 06: spec 06 owns the live and later states (in progress, syncing, completed, failed) and the consent fields. Postgres cannot drop enum values, so `interview_status` is created here with `scheduled` and `cancelled`, and spec 06 adds values with `alter type ... add value` and adds its own columns. This spec adds **no** `consent_*` columns, so nothing is duplicated (the spec 06 review found consent fields duplicated across tables). Mapping to the existing screen (`interview-board.tsx` tests `scheduled`, `awaiting_review`, `completed`): `scheduled` is "Upcoming"; `cancelled` is hidden from the default list and shown under a "Cancelled" filter; "In progress", "Awaiting report" and "Completed" groups stay in the screen and are empty until spec 06 and later phases (Req 10.2).

Constraints and triggers:

- Trigger `interviews_rubric_version_guard`: rejects a change of `rubric_version_id` once a plan item exists for the interview or `status <> 'scheduled'` (Req 2.3). It uses its own SQLSTATE and is mapped to a domain error, as `KV001` is mapped to `RUBRIC_LOCKED` in `0006`.
- Rubric lock on create (Req 2.2): `rubric_versions.locked_at` is the lock column (`0005`, `0006`); once it is set, the `0006` trigger blocks changes to the version and its competencies. The schedule service sets `locked_at = now()` where it is null, in the same transaction that inserts the interview. No new lock mechanism is added. A trigger on `interviews` insert repeats this in SQL (`update rubric_versions set locked_at = now() where id = new.rubric_version_id and locked_at is null`), so any insert path locks the version.
- Index `(workspace_id, scheduled_at)` for the list; index `(workspace_id, application_id)`.
- No column and no call that can change an application's stage. Scheduling code never calls the stage-move service (Req 2.8, test 4.4).

### `interview_participants`

| Column         | Type        | Notes                                                            |
| -------------- | ----------- | ---------------------------------------------------------------- |
| `id`           | uuid        |                                                                  |
| `workspace_id` | uuid        |                                                                  |
| `interview_id` | uuid        | FK `(workspace_id, interview_id)` to `interviews`, cascade       |
| `user_id`      | uuid        | FK `(workspace_id, user_id)` to `workspace_memberships`, cascade |
| `created_at`   | timestamptz |                                                                  |

`unique (interview_id, user_id)` (Req 2.6). The composite FK to `workspace_memberships` blocks assigning a member of another workspace. In Phase 2 every row is an interviewer. spec.md A8 also lists candidate and other participants; spec 06 adds a `kind` column with default `interviewer` when it needs them, so existing rows stay valid.

### `interview_plans`

One current plan per interview (D7).

| Column                        | Type               | Notes                                                                                          |
| ----------------------------- | ------------------ | ---------------------------------------------------------------------------------------------- |
| `id`                          | uuid               |                                                                                                |
| `workspace_id`                | uuid               |                                                                                                |
| `interview_id`                | uuid null          | FK to `interviews`, cascade. Null for a coverage-only analysis (Req 11.2)                      |
| `application_id`              | uuid               | FK to `applications`, cascade. Always set, so the candidate panel can find the latest analysis |
| `status`                      | enum `plan_status` | `queued`, `generating`, `ready`, `failed` (Req 4.7)                                            |
| `revision`                    | integer            | Starts at 1, +1 on every write. Used for the 409 check (Req 7.5)                               |
| `question_count`              | integer            | 3 to 20 (check). Default 8 (D4)                                                                |
| `mix_technical_pct`           | integer            | 0 to 100 in steps of 10 (check); behavioural share is the rest                                 |
| `profile_id`                  | uuid null          | FK to `candidate_profiles`: the profile the AI read. Null when none existed (Req 4.4)          |
| `coverage`                    | jsonb              | Array of coverage entries, validated with Zod before every write                               |
| `claims`                      | jsonb              | Claims to verify                                                                               |
| `gaps`                        | jsonb              | Requirement IDs plus a source each                                                             |
| `carry_over`                  | jsonb              | Items from earlier rounds, or empty                                                            |
| `run_id`                      | uuid null          | FK to `workflow_runs`, set null on delete. Dropped counts and reason codes live on the run     |
| `error_code`, `error_message` | text null          | Safe values only (Req 4.7)                                                                     |
| `generated_at`                | timestamptz null   |                                                                                                |
| `created_at`, `updated_at`    | timestamptz        |                                                                                                |

`unique (interview_id)` where `interview_id is not null`, and `unique (application_id)` where `interview_id is null`. Together they give "one plan per interview" and make the job idempotent (Req 4.6). Coverage, claims, gaps and carry-over are AI output stored as JSON because they are replaced as a whole on each generation and are never edited by a person. Anything a person edits lives in plan items.

Coverage entry: `{ requirementId, level: 'strong'|'partial'|'none', note (<= 40 words), sources: SourceRef[] }`. Claim: `{ id, text, sources }`. Carry-over item: `{ kind: 'question_not_asked', text, sources: [{ kind:'previous_plan', itemId }] }`. All validated by Zod schemas in `packages/validation/src/api/interviews.ts`.

### `interview_plan_items`

One row per question, with its key points, so reorder, pin, soft delete and the revision check are plain updates.

| Column                     | Type                    | Notes                                                                    |
| -------------------------- | ----------------------- | ------------------------------------------------------------------------ |
| `id`                       | uuid                    | Stable. `previous_plan` sources point here                               |
| `workspace_id`             | uuid                    |                                                                          |
| `plan_id`                  | uuid                    | FK `(workspace_id, plan_id)` to `interview_plans`, cascade               |
| `position`                 | integer                 | Display order                                                            |
| `origin`                   | enum `plan_item_origin` | `ai`, `human`, `template` (Req 7.2, 8.5)                                 |
| `ai_question`, `ai_why`    | text null               | What the model wrote. Never overwritten by a person                      |
| `ai_key_points`            | jsonb null              | `{ text, sources }[]`, 3 to 4 entries after validation                   |
| `question`, `why`          | text                    | The value shown. Equals the AI value until a person edits it             |
| `key_points`               | jsonb                   | Shown value, same shape as `ai_key_points`                               |
| `target_type`, `target_id` | enum + uuid             | `requirement` or `competency`, with its ID (Req 8.4). Checked in service |
| `sources`                  | jsonb                   | `SourceRef[]`, at least one (check `jsonb_array_length(sources) >= 1`)   |
| `priority`                 | smallint                | 1 to 3                                                                   |
| `pinned`                   | boolean                 | Set only by a person (Req 7.7)                                           |
| `edited_by`, `edited_at`   | uuid null, timestamptz  | Set when a person changes `question`, `why` or `key_points`              |
| `deleted_at`               | timestamptz null        | Soft delete (Req 7.6)                                                    |
| `normalised_text`          | text                    | `normalise(question)` from `safety/blocklist.ts`, for the repeat check   |
| `created_at`               | timestamptz             |                                                                          |

An item's label is derived: "AI draft" (`origin = ai` and `edited_at is null`), "Edited" (`edited_at` set), "Human", "Template" (Req 7.2). Spec 06 stores "asked" and "dismissed" marks in its own live tables. Until then, carry-over (Req 4.9) lists the non-deleted questions of the earlier plan, labelled "not marked asked".

### RLS and grants

- RLS enabled and forced on all four tables with the same `workspace_id = app.current_workspace_id()` policy used by the spec 04 tables (task 2 copies the pattern of `0006` and does not invent a new one). `app.current_user_id()` is also available to policies.
- Interviewer-only content (D3, Req 3.1): `interview_plans` and `interview_plan_items` get a second `select` policy. It allows rows only when `app.current_user_id()` is an owner or recruiter in `workspace_memberships` for the workspace, or a row in `interview_participants` for the plan's interview. Coverage-only analyses (no interview) are readable by owners, recruiters and interviewers assigned to any interview of that application. Hiring managers match no policy, so the repository returns no content and the API sends `planVisible: false`. The repository also filters, and a missing user setting returns no plan (fail closed). Policies that join other tables use `security definer` helper functions where needed to avoid recursion.
- Minimal grants for the app role: select, insert, update on all four; delete on `interviews`, `interview_participants` and `interview_plan_items`.

### Deletion cascade (Req 12.3)

`candidates -> applications -> interviews -> participants, plans -> plan items` all cascade through the composite FKs, so deleting a candidate removes everything. `interview_plans.run_id` is set null; `workflow_runs` rows hold IDs only. "Delete an interview before it starts" is a service check (`status = 'scheduled'`; spec 06 adds the live-session check to the same function).

## API

All routes use `withApi` (workspace-scoped variant) with a permission, Zod `params`, `query` and `body`, under `/api/v1/workspaces/[workspaceId]/`. Handlers call services, services call repositories that take a `Scope`. Errors are `DomainError`s with a code, mapped to HTTP by the existing handler. Every route is in the tenant-isolation suite (Req 1.4). IDs in bodies (user, application) are checked inside the scope, so a foreign ID gives 404.

| Method and path                                        | Permission                               | Body (Zod, strict)                                                                                                        | Success                                          | Errors                                                                                                                 |
| ------------------------------------------------------ | ---------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------- |
| `GET /interviews`                                      | `interviews.read`                        | query: `status?`, `roleId?`, `from?`, `to?`, `cursor?`                                                                    | 200 `{ items, nextCursor }`                      | 400                                                                                                                    |
| `POST /interviews`                                     | `interviews.manage`                      | `ScheduleInterview`: `applicationId`, `roundType`, `scheduledAt`, `interviewerIds[1..8]`, `note?`, `plan?: { questionCount, mixTechnicalPct }` | 201 `{ interview, planStatus }`                  | 404, 409 `APPLICATION_CLOSED`, 409 `NO_PUBLISHED_RUBRIC`, 400 `VALIDATION`                                             |
| `GET /interviews/[interviewId]`                        | `interviews.read` (own, if interviewer)  | -                                                                                                                         | 200 `{ interview, planVisible }`                 | 404                                                                                                                    |
| `PATCH /interviews/[interviewId]`                      | `interviews.manage`                      | `UpdateInterview`: any of `roundType`, `scheduledAt`, `interviewerIds`, `note`; `rubricVersionId` is an unknown field     | 200 `{ interview }`                              | 404, 409 `INTERVIEW_STARTED`, 400                                                                                      |
| `POST /interviews/[interviewId]/cancel`                | `interviews.manage`                      | `{}`                                                                                                                      | 200                                              | 404, 409 `INTERVIEW_STARTED`                                                                                           |
| `DELETE /interviews/[interviewId]`                     | `interviews.manage`                      | -                                                                                                                         | 204                                              | 404, 409 `INTERVIEW_STARTED`                                                                                           |
| `GET /interviews/[interviewId]/plan`                   | `interviews.read` + plan visibility (D3) | -                                                                                                                         | 200 `{ plan, items }` or `{ planVisible: false }` | 404                                                                                                                    |
| `POST /interviews/[interviewId]/plan/generate`         | `interviews.manage` or `plans.edit`      | `GeneratePlan`: `questionCount?`, `mixTechnicalPct?`, `mode: 'generate' \| 'more' \| 'regenerate'`                        | 202 `{ planId, runId }`                          | 404, 409 `PLAN_BUSY`, 409 `PLAN_LIMIT_REACHED`, 503 `AI_NOT_CONFIGURED`, 429 `AI_BUDGET_EXCEEDED`, 429 `AI_BUSY`       |
| `PATCH /interviews/[interviewId]/plan/items/[itemId]`  | `plans.edit`                             | `EditPlanItem`: `revision`, any of `question`, `why`, `keyPoints`, `pinned`                                               | 200 `{ item, revision }`                         | 404, 409 `PLAN_STALE` (with the current plan), 422 `BLOCKED_CONTENT`, 400                                              |
| `POST /interviews/[interviewId]/plan/items`            | `plans.edit`                             | `AddPlanItem`: `revision`, `question`, `targetType`, `targetId`, `keyPoints?`                                             | 201 `{ item, revision }`                         | 404, 409 `PLAN_STALE`, 409 `PLAN_LIMIT_REACHED`, 422 `BLOCKED_CONTENT`                                                 |
| `DELETE /interviews/[interviewId]/plan/items/[itemId]` | `plans.edit`                             | query: `revision`                                                                                                         | 200 `{ revision }` (soft delete)                 | 404, 409 `PLAN_STALE`                                                                                                  |
| `PUT /interviews/[interviewId]/plan/order`             | `plans.edit`                             | `{ revision, itemIds[] }` (exactly the live item IDs)                                                                     | 200 `{ revision }`                               | 404, 409 `PLAN_STALE`, 400                                                                                             |
| `POST /applications/[applicationId]/cv-analysis`       | `interviews.manage`                      | `{}`                                                                                                                      | 202 `{ planId, runId }`                          | 404, 409 `NO_PROFILE`, 503 `AI_NOT_CONFIGURED`, 429 `AI_BUDGET_EXCEEDED`                                               |
| `GET /applications/[applicationId]/cv-analysis`        | `interviews.read` + plan visibility      | -                                                                                                                         | 200 `{ coverage, generatedAt, status }`          | 404                                                                                                                    |

Rules shared by the routes:

- **Interviewer scope.** For the `interviewer` role, reads and writes on an interview not assigned to them return 404, not 403 (Req 1.3). Hiring managers get 200 with `planVisible: false` on the interview and no content on plan routes (Req 3.3). Hiring manager scope is decided in one place: roles they are assigned to (`job_role_hiring_managers`), which also settles the D2 wording: they see schedule, round and interviewers, never plan content.
- **Permission map** (task 1.1): owner and recruiter hold `interviews.read`, `interviews.manage`, `plans.edit`; interviewer holds `interviews.read` and `plans.edit`; hiring manager holds `interviews.read` only. Row scoping (assigned only, assigned roles only) is in the repository, not in the permission helper.
- **Validation.** `z.strictObject`. `questionCount` integer 3 to 20; `mixTechnicalPct` a multiple of 10 from 0 to 100; `note` at most 1,000 characters; `question` at most 30 words; key point at most 25 words.
- **Safety on human text.** Item `PATCH` and `POST` run `checkBlocklist(text, 'question')` and the classifier when available. Blocked text returns 422 `BLOCKED_CONTENT` with "This question touches a topic we don't allow in interviews." (no category, no echo). If the classifier is down, the blocklist alone decides for human text because a person is accountable for it. Model-written text fails closed (Req 6.2, 6.6).
- **Enqueue.** `generate` and `cv-analysis` insert the plan row (`queued`), the `workflow_runs` row and the pg-boss job in one transaction through the runner's start path, with input `{ planId }` (IDs only, Req 13.2). `POST /interviews` does the same when AI is configured (default form values when `plan` is absent). With AI off, scheduling still succeeds and the response has `planStatus: 'none'` (Req 13.1).
- **Audit** (IDs and counts only): `interview.scheduled`, `interview.updated`, `interview.cancelled`, `interview.deleted`, `plan.generated` (item count, dropped counts), `plan.edited` (counts of edited, added, deleted, pinned), `cv_analysis.requested`.
- **Error codes** added to `ErrorCode` in `packages/shared/src/errors.ts` (UPPER_SNAKE, like `RUBRIC_LOCKED`): `APPLICATION_CLOSED`, `NO_PUBLISHED_RUBRIC`, `INTERVIEW_STARTED`, `PLAN_STALE`, `PLAN_BUSY`, `PLAN_LIMIT_REACHED`, `BLOCKED_CONTENT`, `NO_PROFILE`. Existing `AI_NOT_CONFIGURED`, `AI_BUDGET_EXCEEDED`, `AI_BUSY`, `NOT_FOUND`, `VALIDATION`, `FORBIDDEN` are reused. HTTP: 409 for the conflicts, 422 for `BLOCKED_CONTENT`. Each code has one safe, actionable message.

## Prep workflow

Registered in `WORKFLOW_SPECS` (`packages/ai/src/workflows/specs.ts`) the way `rubric.draft` and `cv.parse` are:

```ts
"interview.prep": {
  type: "interview.prep",
  input: z.strictObject({ planId: z.uuid() }), // IDs only; interview and application come from the plan row
  budgetUsd: 0.3,
  maxConcurrency: 2,
},
```

The definition lives in `packages/ai/src/workflows/interview-prep.ts` as `interviewPrepWorkflow({ executor, safety })` and is added to the `workflows` list of `WorkflowRunner` in `createAiRuntime` (`runtime.ts`). The worker runs it. Like the existing workflows it is a LangGraph `StateGraph` (`Annotation`, `StateGraph`, `START`, `END`) whose `build(runtime, checkpointer)` compiles with the checkpointer the runner supplies: the tenant-scoped `RlsCheckpointSaver` (tables `graph_checkpoints`, `graph_writes`) with `thread_id = run.id`. A restart resumes at the last finished node and does not repeat finished model calls.

### Nodes

| #   | Node              | Kind              | What it does                                                                                                                                                                                                                                                                                                                                   |
| --- | ----------------- | ----------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | `load`            | code              | Through tenant-scoped repository functions that take a `Scope`: plan row, requirements (ID, text, priority), the interview's rubric version and competencies with anchors, the latest `candidate_profiles` row (facts and spans), the CV text for quote checks, earlier plans of the same application. Sets status `generating`. No profile: sets `noProfile` and skips node 2 (Req 4.4). |
| 2   | `coverage_claims` | agent             | One call to `interviews.coverage_analyst`: coverage per requirement, claims to verify. Skipped when `noProfile`.                                                                                                                                                                                                                              |
| 3   | `carry_over`      | code              | Builds carry-over from earlier plans (Req 4.9). No model.                                                                                                                                                                                                                                                                                      |
| 4   | `questions`       | agent             | One call to `interviews.question_writer` for the number still needed, with the mix, given coverage, gaps, claims, requirement and competency text, and the existing question texts to avoid. Conditional edge to `template` when AI is off or the classifier is down.                                                                          |
| 5   | `answer_guide`    | agent             | One call to `interviews.answer_guide`: 3 to 4 key points per question, sources limited to the question's target requirement or competency anchor.                                                                                                                                                                                              |
| 6   | `validate`        | code              | Source validation, length limits, dedupe, ordering, target checks (below).                                                                                                                                                                                                                                                                     |
| 7   | `safety`          | code + classifier | `SafetyFilter` on every question, key point and claim. Blocked items are dropped and counted.                                                                                                                                                                                                                                                  |
| 8   | `repair`          | conditional       | If too few valid questions remain and no repair has run, one constrained call to `question_writer` in repair mode (failure codes only, no content), then back to `validate`.                                                                                                                                                                   |
| 9   | `template`        | code              | Code-built questions for uncovered must-haves and claims (Req 8.5) when nothing else produced questions.                                                                                                                                                                                                                                       |
| 10  | `persist`         | code              | One transaction: merge items by the merge rule, write coverage, claims, gaps and carry-over, set `ready`, bump `revision`, store dropped counts on the run, write audit `plan.generated`.                                                                                                                                                      |

Failure: a `WorkflowError(code)` ends the run with that code (codes match `/^[A-Z][A-Z0-9_]{2,40}$/`). A final handler sets the plan to `failed` with the safe code and message and leaves items and earlier coverage unchanged (Req 4.7). Codes: `PREP_NO_INPUT` (role without requirements and no rubric), `PREP_INVALID_OUTPUT`, `PREP_SAFETY_UNAVAILABLE`, `PREP_TIMEOUT`, and `AI_BUDGET_EXCEEDED` (raised by the gateway before a call).

Idempotency (Req 4.6): the plan row is the lock. The job claims it with `update ... where status = 'queued'`, so a duplicate job does nothing. `persist` is one transaction; a retry that finds the run already persisted exits. Retried items cannot duplicate because the merge rule drops any question whose `normalised_text` already exists in the plan, deleted ones included.

Coverage-only mode (`interview_id` null, from "Analyse CV against this role"): nodes 1, 2 and 10 only, using the role's latest published rubric version for context. It never schedules, never asks for questions and never changes a stage (Req 4.10, 11.2).

### Merge rule ("Generate more" and "Regenerate")

A pure function `mergePlanItems(existing, incoming, { mode, limit: 20 })`, one home in `packages/ai/src/workflows/interview-prep-merge.ts` (task 3.3 may place it in `packages/database` if repositories need it, but not in both):

- Keep every existing item that is pinned, edited, `origin = human`, or soft-deleted. In `more` mode keep all existing AI items too.
- `regenerate` replaces only AI items that are neither pinned nor edited.
- Drop an incoming item whose `normalised_text` equals an existing item (deleted included), or whose `(target_id, first source)` equals an existing live item.
- Keep live questions at most `question_count` and never above 20; must-have targets first.
- Never set `pinned`, never alter a human value, never delete a row (Req 7.7).

### Sources and grounding

Source kinds in this phase (a subset of spec.md A9 `SourceRef`): `cv { factId, quote }`, `requirement { requirementId }`, `competency { competencyId }`, `previous_plan { itemId }`. A Zod discriminated union in `packages/validation`.

Validation in code (node 6):

1. `requirement` and `competency` IDs must exist in the sets loaded at node 1 for this workspace, role and rubric version. Others are dropped.
2. `cv` sources: `factId` must exist in the profile read at node 1 (`profileFactLookup` from `safety/grounding.ts`), and the quote must be found in the CV text. `locateQuote(cvText, quote)` returns `{ start, end, quote }`; no match drops the source. The span is stored with the source so the UI opens the CV at the right place (Req 5.4). Where a quote is checked against stored fact text, `checkGrounding` with kind `cv` is used, as in `cv-parse.ts`.
3. `previous_plan` item IDs must belong to an earlier plan of the same application.
4. An item with no valid source is dropped. Exception: a coverage entry of level `none` keeps its `requirement` source and its note is replaced by the fixed text "Insufficient evidence in the CV" (Req 5.2).
5. Key points: sources limited to the question's target requirement or competency anchor. Fewer than 3 valid points leaves `key_points = []` and the UI shows "Key points unavailable" (Req 9.2).
6. CV facts that the blocklist flags as protected-trait content are removed at node 1, so the model never sees them as possible claims (Req 6.4).

Dropped counts per reason (`UNKNOWN_ID`, `QUOTE_NOT_FOUND`, `NO_SOURCE`, `BLOCKED`, `TOO_LONG`, `DUPLICATE`) go on the run record as numbers. No content is logged (Req 5.5).

### Safety

- Node 7 uses `SafetyFilter` (`safety/classifier.ts`: agent `safety.classifier` v2, prompt `safety.classify` v2). The deterministic blocklist (`checkBlocklist`, context `question`) runs first, then the classifier. Fail closed: if the classifier fails or times out, **all model-written** questions, key points and claims of the run are dropped and the graph goes to `template` (Req 6.2). Template questions are built from stored requirement and claim text with fixed wording, so they carry no model text.
- Untrusted input: CV text and earlier-round text are passed in prompt variables declared `untrusted` in the prompt front matter (`untrusted: cv_text=cv`, as in `cv.parse/v1.md`), so `safety/untrusted.ts` wraps them as data. The injection fixture asserts the plan does not change (Req 6.5).
- The code checks word limits (30 for a question, 20 for a why, 25 for a key point). The output schemas have no field for a rating, score, verdict or comparison, so the model cannot return one.

## Agent registry entries

Defined in `packages/ai/src/workflows/interview-prep.ts` as `AgentDefinition` objects and added to `new AgentRegistry([...], { prompts, tools })` in `createAiRuntime`. The registry validates at worker start, so a bad entry stops the worker (spec 02 Req 4.2).

| Agent id                      | Tier       | Prompt id and file                                                              | Output schema (Zod)                                                                     | Budget (USD) | Timeout | `retry.maxAttempts` | Permissions and tools |
| ----------------------------- | ---------- | ------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------- | ------------ | ------- | ------------------- | --------------------- |
| `interviews.coverage_analyst` | `balanced` | `interview.prep.coverage`, `packages/ai/prompts/interview.prep.coverage/v1.md`  | `{ coverage: [{ requirementId, level, note, sources }], claims: [{ text, sources }] }`  | 0.10         | 60 s    | 2                   | none; no free tools   |
| `interviews.question_writer`  | `balanced` | `interview.prep.questions`, `packages/ai/prompts/interview.prep.questions/v1.md` | `{ questions: [{ question, why, targetType, targetId, priority, sources }] }` (max 20)  | 0.10         | 60 s    | 2                   | none                  |
| `interviews.answer_guide`     | `fast`     | `interview.prep.guide`, `packages/ai/prompts/interview.prep.guide/v1.md`        | `{ guides: [{ questionIndex, keyPoints: [{ text, sources }] }] }`                       | 0.05         | 45 s    | 2                   | none                  |

Notes:

- Tiers are names resolved by the model router from env. The model per tier is an open product decision and is not set here.
- Each prompt file starts with front matter (`id`, `version`, `description`, `untrusted`) like `cv.parse/v1.md`. Stable instructions come first and variable data last, for prompt caching.
- `retry.maxAttempts >= 1` is required by the registry. 2 means one retry for errors that can recover (spec 02).
- No agent gets a tool. Node 1 loads all context with tenant-scoped code and passes it in, so tenant scope never depends on a model's tool choice.
- The workflow budget is the 0.3 USD in `WORKFLOW_SPECS`. The gateway checks before each call. Every call goes through the AI gateway; the OpenAI SDK is imported nowhere else (Req 13.4).
- Context per agent: coverage gets requirement texts and the profile facts, not the whole CV; the writer gets the coverage result, requirement texts, competency names and anchors; the guide gets the questions with their target's text and anchors only.

## UI wiring

Rules from `ui.md`: keep the existing design and components (`Panel`, `Pill`, buttons, portal drawers and modals), read data in server components, call the API from client components with Zod-checked responses, leave no sample data, work at 1440 px and 390 px.

| Screen and file                                                                       | Real data                                                                  | Mapping and states                                                                                                                                                                                                                                                                                                                                                                                                                    |
| ------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interviews list: `apps/web/src/app/app/[workspace]/interviews/page.tsx` and `components/app/interview-board.tsx` | `GET /interviews` through a service in the server component | Keep the groups and the `status` tests. `scheduled` is "Upcoming". "In progress", "Awaiting report" and "Completed" stay and show honest empty states until later specs (Req 10.2). `cancelled` sits under a filter. Demo exports removed. Row: candidate, role, round, time in viewer locale, interviewers, plan status pill.                                                                                                       |
| Schedule dialog (new portal modal)                                                    | Open applications, members who can interview, the published rubric version | Opened from the list, the candidate drawer and the candidate profile (Req 10.3). Field errors come from `VALIDATION`. `NO_PUBLISHED_RUBRIC` shows "Publish a rubric for this role first" with a link to the role. `APPLICATION_CLOSED` shows a plain message.                                                                                                                                                                     |
| Interview prep page (new route `interviews/[interviewId]`)                            | `GET /interviews/[id]`, `GET .../plan`                                      | Header with candidate, role, round, time, interviewers, rubric version. "Start live session" disabled with "Available in the desktop app" (Req 10.4). Plan form (count, mix) and buttons. States: loading; `queued`/`generating` (polls every 3 s, stops at `ready` or `failed`); `failed` (safe message plus manual path); empty; no profile ("No CV analysis"); permission denied; hiring manager ("The plan is for interviewers"); AI off (buttons disabled with "AI is not configured"). |
| Plan view (client component in the prep page)                                         | Plan and items                                                             | Sections: CV coverage (`strong`, `partial`, "No evidence in the CV", always with a text label), claims to verify, gaps, questions, carry-over. Each question: text, why, target, source chips, key points collapsed, labels "AI draft" / "Edited" / "Human" / "Template", pin, edit, delete, move up and down (keyboard reorder). Revision sent with every write; `PLAN_STALE` reloads the plan with a notice. "Generate more" disabled at 20 with a reason. "Regenerate plan" asks for confirmation in a modal. |
| Source chip                                                                           | `SourceRef`                                                                | `cv`: opens the CV text in a drawer at the stored span, highlighted. `requirement` and `competency`: link to that item on the role. `previous_plan`: scrolls to the carry-over item.                                                                                                                                                                                                                                                  |
| Candidate profile and drawer "CV vs requirements" panel (spec 04 candidate components) | `GET /applications/[id]/cv-analysis`                                       | Replaces "Not analysed yet" once an analysis exists. Per requirement: level with source chips, labelled "AI generated". No score, percentage or ranking. Hiring manager: "For interviewers". "Analyse CV against this role" for `interviews.manage`, disabled when AI is off.                                                                                                                                                          |

Dates are sent as ISO UTC strings and formatted in the browser locale. Storage keys never reach the client.

## Error handling summary

| Situation                                  | Code (HTTP)                           | User sees                                                      |
| ------------------------------------------ | ------------------------------------- | -------------------------------------------------------------- |
| No access, other workspace, not assigned   | `NOT_FOUND` (404)                     | The not-found state                                            |
| Missing permission                         | `FORBIDDEN` (403)                     | Permission-denied state                                        |
| Closed application                         | `APPLICATION_CLOSED` (409)            | "This application is closed. Interviews can't be scheduled."   |
| Role without a published rubric            | `NO_PUBLISHED_RUBRIC` (409)           | "Publish a rubric for this role first."                        |
| Interview already started                  | `INTERVIEW_STARTED` (409)             | "This interview has started and can't be changed here."        |
| Stale plan save                            | `PLAN_STALE` (409)                    | "The plan changed. Showing the latest version."                |
| A run is already queued or running         | `PLAN_BUSY` (409)                     | "A plan is being generated."                                   |
| At 20 questions                            | `PLAN_LIMIT_REACHED` (409)            | Button disabled with the reason                                |
| Blocked question text                      | `BLOCKED_CONTENT` (422)               | "This question touches a topic we don't allow in interviews."  |
| No parsed profile (analysis)               | `NO_PROFILE` (409)                    | "No CV analysis", with a link to the CV                        |
| AI off                                     | `AI_NOT_CONFIGURED` (503)             | "AI is not configured"; manual path stays                      |
| Budget used up, queue full                 | `AI_BUDGET_EXCEEDED`, `AI_BUSY` (429) | Clear message; manual path stays                               |
| Workflow failure                           | plan `failed` with a `PREP_*` code    | Safe message on the plan; earlier plan unchanged               |

Messages never contain candidate content, stack traces or secrets.

## Testing strategy

- **Unit** (`pnpm test`): permission map; Zod schemas (count 3 to 20, mix steps, note length, strict objects); scheduling rules (rubric lock, closed stage, no published rubric); source validator (every drop reason); plan validator (word limits, key point count, ordering); `mergePlanItems`; template builder; safety filter on questions and key points; status-to-screen mapping.
- **Integration on real PostgreSQL** (`pnpm test:integration`): RLS on all four tables; plan visibility policy (assigned interviewer, unassigned interviewer, hiring manager, recruiter); composite FKs (application, rubric version, interviewer); rubric lock on create and the version guard trigger; double assignment; migration re-applies cleanly and leaves spec 04 rows unchanged; cascade on candidate delete; one cross-workspace API test per resource type (interview, participant, plan, plan item, cv-analysis): workspace A with B's IDs gets 404 and B's rows are unchanged; a rolled-back request leaves no job.
- **Property tests (fast-check):** (1) random workspaces and interviews: each workspace lists only its own rows; (2) for random existing and incoming items, `mergePlanItems` never removes or changes pinned, edited, human or deleted items, never exceeds 20 live questions and never repeats a normalised text; (3) for random model output, every kept item has at least one valid source; (4) protected-topic questions, built from the blocklist categories plus random surrounding words, are always blocked.
- **Workflow tests** (fake provider and recorded fixtures, `pnpm test --filter @ii/ai`): normal run with sources resolved; blocked question dropped; invalid source dropped; no profile; budget exceeded; repair attempt; retry gives no duplicates; "Generate more" keeps pinned and edited items; classifier down gives templates only; CV with an injection attempt changes nothing; CV with no usable facts; role with no must-haves; fully matching CV. The no-network test guard stays on, so no test reaches a paid provider.
- **Evaluation** (`pnpm eval --fixtures`, `evals/datasets/`, hand-written synthetic data): share of kept items with a valid source (target 100%), share of must-have requirements with a coverage entry, share of questions passing safety, generation time. Prompt changes are gated on these numbers.
- **E2E** (Playwright, `pnpm test:e2e`): schedule an interview, generate a plan on the fake provider (or a seeded plan when AI is off, as spec 04 does), edit and pin a question, "Generate more" keeps both, the candidate profile shows the coverage panel; the prep page at 390 px; a hiring manager sees no plan.
- Lint, typecheck and format must pass. The final report gives exact commands and results.

## Risks and open points

| Risk or open point                                                                                                                  | Handling                                                                                                                                                                       |
| ----------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Spec 06 shapes the interview tables differently (statuses, consent, participants).                                                  | Phase 2 defines only `scheduled` and `cancelled` and no consent fields. Task 0 confirms the alignment. Spec 06 adds enum values and columns; this spec never changes them.      |
| Plan visibility policies join `workspace_memberships` and `interview_participants` inside RLS, which can be slow or recursive.      | `security definer` helpers where needed, indexed joins, an RLS integration test for every role, and repository filtering as a second layer (fail closed).                       |
| The model returns plausible but ungrounded coverage or key points.                                                                  | Sources are checked in code; no valid source means dropped; `none` coverage reads "insufficient evidence". The eval set measures the valid-source share.                        |
| A job-related question still hints at a protected topic.                                                                            | Blocklist and classifier, fail closed, property test, injection fixture. Interviewer edits pass the same filter. Residual risk goes in the dev log.                            |
| Interviewers read key points as an answer key or a verdict.                                                                         | Labelled "What a good answer includes", collapsed, never a score or verdict, not an assessment input (Req 9.3).                                                                |
| "Not asked" carry-over is weak until spec 06 records asked questions and later specs add reports.                                   | Labelled as such (Req 4.9). When marks exist, the same query uses them.                                                                                                        |
| Two interviewers edit at once, or an edit happens during generation.                                                                | `revision` check (409 `PLAN_STALE`); `persist` merges into the latest items in one transaction and never overwrites human values; `PLAN_BUSY` blocks a second run.             |
| Cost per plan.                                                                                                                      | Three small calls, tier choices, a 0.3 USD workflow budget, workspace daily and monthly limits from spec 02, manual path when exhausted.                                       |
| Defaults still to confirm: round types, question count, who sees plans, regenerate behaviour, rubric version choice (D1 to D4, D6, D8). | Listed in requirements.md; task 0 stops for the owner before dependent work.                                                                                                   |
| Prompt naming: the registry binds one prompt to one agent, so there are three prompt ids.                                           | Task 9.1 names the three prompt directories to match this design.                                                                                                              |
