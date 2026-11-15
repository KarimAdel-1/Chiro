# Implementation Plan: Interview Prep (Phase 2)

Each task ends with its verification step; report exact commands and results. Tasks 1–9 don't need a model: they build the data, the manual path, the templates and the screens. Tasks 10 and 12 need spec 02 tasks 1–7. UI task 9 comes before workflow task 10 on purpose, so the manual path ships first; this differs from the order in the Crew brief. Tests never call a paid provider, and E2E runs with `AI_DISABLED=1` (AI generation is proven by fake-provider workflow tests). Stop and ask before any task marked **⚠ decision** or **⚠ paid call: ask first**. Tick a box only after its Verify line has run.

- [ ] 0. **⚠ decision** Confirm D1 (round types Screening 30, Technical 60, Behavioural 45, Final 45 minutes; planned duration per interview; no planned mode), D2 and D3 (who schedules, who reads plans; hiring managers see no plan content and no CV coverage), D4 (default 8 questions, range 3–20, "Generate more" adds 3), D6 ("Generate more" and "Regenerate plan" keep pinned, edited, human, template and deleted items), D8 (latest published rubric version; a role without one can't be scheduled), D9 (assigned interviewers open candidate, role and CV content only through their interviews) and D10 (cancelled is final)
  - Record each answer in `requirements.md` ("Decisions recorded in this spec"); a changed decision is fixed in all three documents before code starts. The shared contracts with spec 06 (rows A1–A11 of the review) are already aligned in spec 06 rev 2.1.
  - Verify: `git grep -n "Pending product-owner confirmation" .kiro/specs/05-interview-prep/requirements.md` lists only the decisions the owner left open
  - _Requirements: 1.2, 2.1, 2.2, 2.5, 3.3, 8.1, 8.2, 15.1_

- [ ] 1. Permissions, shared contracts and validation schemas
  - [ ] 1.1 `packages/shared`: `interviews.read`, `interviews.manage` and `plans.edit` with the role map from design.md; `isLimitedToAssignedInterviews(role)` next to `isLimitedToAssignedRoles`; the new error codes (`APPLICATION_CLOSED`, `NO_PUBLISHED_RUBRIC`, `INTERVIEW_STARTED`, `INTERVIEW_CANCELLED`, `PLAN_STALE`, `PLAN_BUSY`, `PLAN_LIMIT_REACHED`, `BLOCKED_CONTENT`, `NO_PROFILE`) with safe messages; update the snapshot test
  - [ ] 1.2 `packages/validation`: export `ProfileFactId` from `api/candidates.ts` and use it in `ProfileFact` (no behaviour change); new `sources.ts` with `SourceRef` (`cv` with `quote ≤ 400` and optional span, `requirement`, `competency` with optional `anchorLevel`, `plan_item` with `z.uuid()`, `previous_report`) and `KeyPoint` (≤ 160 characters, 1–3 sources); `api/interviews.ts` with `INTERVIEW_STATUSES` (all six), `PREP_STATUSES`, schedule and update bodies (planned duration 10–240, note ≤ 1,000 characters), plan form (count 3–20, mix in steps of 10), `GeneratePlan` (`mode`, `add` 1–10), plan item (with `kind` and `origin`), edit with revision, and the coverage, claim, gap, carry-over and `generation` shapes
  - [ ] 1.3 `packages/shared/src/interviews.ts`: `DEFAULT_ROUND_TYPES` with labels and default durations (no hard-coded list in screens)
  - [ ] 1.4 `packages/validation/src/jobs.ts`: `JOBS.interviewPrepStart = "interview.prep.start"`, `InterviewJobPayload { workspaceId, interviewId }`, queue options like `cv.parse`
  - [ ] 1.5 Unit tests: permission map; interviewer limited to assigned interviews; hiring manager has no `plans.edit`; a UUID rejected as a fact ID and `f_x` rejected as a UUID; a `SourceRef` with an extra key rejected; key point over 160 characters or without a source rejected; count, mix, duration and note limits; unknown fields rejected; no score, rating or ranking field in any plan schema
  - Verify: `pnpm test --filter @ii/shared --filter @ii/validation`
  - _Requirements: 1.1, 1.2, 1.6, 2.1, 2.4, 4.7, 5.1, 7.2, 7.5, 8.1, 9.1, 13.2, 14.1_

- [ ] 2. Database schema, RLS and integrity
  - [ ] 2.1 Drizzle schema for `interview_round_types`, `interviews`, `interview_participants`, `interview_plans` and `interview_plan_items` (design.md): enums `interview_status` (six values), `plan_item_origin`, `plan_question_kind`, target type; composite FKs on workspace (application and plan cascade; rubric version and round type `NO ACTION`; profile `on delete set null (profile_id)`; user to `workspace_memberships`); `unique (workspace_id, id)` on interviews, plans and plan items, and the additive one on `candidate_profiles`; unique `(interview_id, user_id)`; the two partial unique indexes on plans; indexes
  - [ ] 2.2 Migration `0012`: tables, the `0006`-style isolation policy loop, minimal grants, `interviews_guard` (SQLSTATE `KV002`: rubric version change after plan items or a start; insert not `scheduled`; SQLSTATE `KV003`: changes to a cancelled row, cancel from a status other than `scheduled`; cascading deletes allowed), the after-insert rubric-lock trigger, round-type backfill for existing workspaces; `createWorkspace` and the seed script insert the defaults
  - [ ] 2.3 RLS stays workspace isolation only (no user-based policy); plan visibility is task 3 and 5 (D3)
  - [ ] 2.4 Integration tests: RLS on every new table; cross-workspace FK rejection (application, rubric version, round type, profile, interviewer); rubric lock trigger and the guard (both SQLSTATEs); double assignment rejected; migration re-applies cleanly and leaves spec 04 data untouched; workspace delete with interviews, plans and a locked rubric succeeds
  - [ ] 2.5 Property-based test (fast-check): random workspaces and interviews, each workspace lists only its own rows
  - Verify: `pnpm db:migrate && pnpm test:integration --filter @ii/database` (the migration hook also runs the isolation suite)
  - _Requirements: 2.2, 2.3, 2.4, 2.5, 2.6, 3.1, 12.1, 12.2, 12.6, 12.7, 14.2, 14.3_

- [ ] 3. Repositories (Scope only) for round types, interviews, participants, plans and plan items
  - [ ] 3.1 Interview repository: create with participants, list and get for an `InterviewViewer` (`all`, `participant`, `roles`), reschedule, assign and unassign, cancel, delete; `KV002` → `INTERVIEW_STARTED` and `KV003` → `INTERVIEW_CANCELLED`; interviews without a participant appear in no interviewer's list
  - [ ] 3.2 Plan repository: get current plan with live items, analysis plan upsert by application, add, edit, reorder, pin, soft delete, revision check, `start_error_code`, plan IDs and application IDs for a candidate, `carryOverItems(scope, applicationId, beforeInterviewId)` (earlier non-cancelled plans, non-deleted items)
  - [ ] 3.3 Round-type repository: list active round types in order
  - [ ] 3.4 Integration tests per repository: own workspace only; each viewer kind sees only its rows; a workflow scope with `userId = null` reads and writes plans; cancelled interviews excluded from carry-over
  - Verify: `pnpm test:integration --filter @ii/database`
  - _Requirements: 1.3, 2.9, 3.1, 4.9, 7.5, 7.6, 12.1, 14.2_

- [ ] 4. Light entries and pure plan functions in `packages/ai` (no model)
  - [ ] 4.1 `@ii/ai/safety` (`src/safety/light.ts`: `checkBlocklist`, `normalise`, `locateQuote`) in `package.json` exports
  - [ ] 4.2 `mergePlanItems` in `workflows/interview-prep-merge.ts` (design.md merge rule: keep pinned, edited, human, template, seed and deleted items; no repeat of a normalised text or the same target and first source; fill to `questionCount`; cap 20; must-haves first); unit tests
  - [ ] 4.3 `buildTemplateQuestions` in `workflows/interview-prep-templates.ts`: one per uncovered must-have and one per `profile.claims` fact with a CV span, fixed wording, stored text cut to 30 words, `checkBlocklist(text, "report")` on each, labelled `template`, sources built from the requirement or fact; unit tests
  - [ ] 4.4 `@ii/ai/prep` (`src/prep.ts`) exports; a unit test imports `@ii/ai/safety` and `@ii/ai/prep` with `openai` and `@langchain/langgraph` mocked to throw
  - [ ] 4.5 Property test (fast-check): `mergePlanItems` never removes or changes pinned, edited, human or template items, never exceeds 20 live questions, never repeats a normalised text
  - Verify: `pnpm test --filter @ii/ai`
  - _Requirements: 6.6, 7.3, 7.7, 8.2, 8.3, 8.5, 13.4, 14.1, 14.3_

- [ ] 5. Scheduling: access helper, services and API
  - [ ] 5.1 `services/interview-access.ts`: `interviewViewer(scope, role)` and `requireInterview(scope, role, id)` with `canReadPlan` (hiring managers false even with a participant row)
  - [ ] 5.2 Services: schedule (latest published rubric version, lock in the same transaction, refuse when the stage `kind <> 'active'` and when no published version exists, planned duration from the round type, hiring managers refused as interviewers, plan row with revision 1, `interview.prep.start` enqueued in the same transaction only when `aiEnabled()`), reschedule, assign and unassign, cancel (keeps the plan, final), delete (`scheduled` or `cancelled`; `deleteWorkflowRunsForInput(scope, "interviewId", …)` first); none of them changes the application's stage
  - [ ] 5.3 `removeCandidate`: also `deleteWorkflowRunsForInput(scope, "applicationId", applicationIds)` before `deleteCandidate`, in the same transaction
  - [ ] 5.4 Routes under `/api/v1/workspaces/[workspaceId]/…` built with `withApi` (one permission each): list and create interviews, get (with `context`: candidate name, role title, requirements, competencies with anchors), update, cancel, delete, `GET …/cv` (extracted text and fact spans of the plan's profile, plan readers only, no storage key, `NO_PROFILE` when there is none); audit `interview.scheduled`, `interview.updated`, `interview.cancelled`, `interview.deleted`, `interview.cv_viewed` with IDs only
  - [ ] 5.5 Integration tests: every route in the tenant-isolation suite (B's IDs, also inside the body); assigned interviewer, unassigned interviewer, hiring manager and recruiter scoping; interviewers still get 403 on candidate and role routes; candidate delete with a failed prep run (checkpoints kept) leaves no `workflow_runs`, `graph_checkpoints` or `graph_writes` row for their applications; a rolled-back schedule leaves no job
  - [ ] 5.6 A static test that nothing in `apps/`, `packages/` or `evals/` calls the stage-move service from interview or plan code
  - Verify: `pnpm test:integration --filter @ii/web`
  - _Requirements: 1.2, 1.3, 1.4, 2.1, 2.2, 2.5, 2.6, 2.7, 2.8, 2.9, 3.3, 4.1, 12.3, 12.4, 14.2, 15.1, 15.2, 15.3, 15.4_

- [ ] 6. Plan editing: services and API
  - [ ] 6.1 Services: get plan with `toPrepView` (design.md table); add, edit, reorder, pin and unpin, soft delete, edit key points and kind; `checkBlocklist(text, "question")` from `@ii/ai/safety` on human text (422 `BLOCKED_CONTENT`, no echo); `normalised_text` with `normalise`; revision check returns 409 with the current plan; 20-question cap
  - [ ] 6.2 `POST …/plan/templates`: `buildTemplateQuestions` merged with `mergePlanItems` in `more` mode; works with AI off
  - [ ] 6.3 Routes: get plan, patch, add and delete items, reorder, templates; audit `plan.edited` with counts and IDs only
  - [ ] 6.4 Tests: AI values and human values stored apart (`ai_*`, shown fields, `edited_by/at`, `origin`); a human edit never touches `ai_*`; with AI off, templates and manual edits still work
  - [ ] 6.5 Isolation suite entries; a hiring manager gets `planVisible: false` and no content; plan content absent from audit metadata and logs
  - Verify: `pnpm test --filter @ii/web && pnpm test:integration --filter @ii/web`
  - _Requirements: 1.4, 3.1, 3.2, 3.3, 4.7, 6.6, 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 7.7, 8.3, 8.5, 9.4, 12.4, 13.1, 14.1, 14.2_

- [ ] 7. Starting prep runs: workflow specs, the start job and the AI-off guard
  - [ ] 7.1 Register `interview.prep` (`interviewId`, `applicationId`, `mode`, `questionCount`, `mixTechnicalPct`; 0.3 USD; concurrency 2) and `interview.cv_analysis` (`applicationId`; 0.1 USD; concurrency 2) in `WORKFLOW_SPECS`
  - [ ] 7.2 Worker: `processInterviewPrepStart` in `apps/worker/src/jobs/ai.ts` (the `processCvParse` pattern; skip when not `scheduled` or already generated; key `interview.prep:${interviewId}:scheduled`; busy → retry; budget refused or last attempt → `start_error_code` and `start_error_at`), registered with its queue
  - [ ] 7.3 Web services for "Generate plan", "Generate more", "Regenerate plan" and "Analyse CV against this role": visibility first, then `aiEnabled()` (503 `AI_NOT_CONFIGURED`), then `latestWorkflowRunFor` (queued or running → 409 `PLAN_BUSY`), `more` → `questionCount = live + add` (≤ 20, else 409), start through `getWorkflowStarter()` with a request-ID idempotency key, `mapAiStartError`; audit `plan.generation_requested` and `cv_analysis.requested`
  - [ ] 7.4 Integration tests: AI off → no job, no run, no model call; another workspace's job payload and extra fields refused; a refused start shows `failed` with its code, and a later click starts a new run; a dead-lettered run shows `failed` and doesn't block the next run; a second click while queued → `PLAN_BUSY`
  - Verify: `pnpm test:integration --filter @ii/web --filter @ii/worker`
  - _Requirements: 4.1, 4.6, 4.7, 4.8, 13.1, 13.2, 14.2_

- [ ] 8. Planner validation and safety (code only, no model)
  - [ ] 8.1 Source validator: allowed kinds; requirement, competency (and anchor level) and plan item IDs against the loaded sets; `cv` sources with `profileFactLookup`, a CV span and `locateQuote` (code stores the span and a ≤ 400-character quote); claims built by code from the selected fact; `previous_report` dropped until reports exist; an item without a valid source dropped, except a `none` coverage entry that cites its requirement and reads "insufficient evidence in the CV"
  - [ ] 8.2 Plan validator: question ≤ 30 words, why and claim reason ≤ 20 words, coverage note ≤ 40 words, `KeyPoint` (≤ 25 words, 1–3 sources limited to the target; fewer than 3 valid → "Key points unavailable"), must-haves first, each question names its target, technical split within one of the chosen share; drop counts per reason code
  - [ ] 8.3 Safety pass: profile facts flagged by `checkBlocklist(text, "report")` removed before any agent; `SafetyFilter` (blocklist then classifier) on every model-written question, why, key point and claim reason; fail closed (classifier down → model text dropped, templates only); counts only, content never logged
  - [ ] 8.4 Unit tests for every drop rule; property tests (fast-check): every kept item has a valid source, protected-topic questions are always blocked
  - Verify: `pnpm test --filter @ii/ai`
  - _Requirements: 4.3, 5.1, 5.2, 5.3, 6.1, 6.2, 6.3, 6.4, 6.7, 8.1, 8.4, 9.1, 9.2, 9.3, 14.1, 14.3_

- [ ] 9. UI wiring: scheduling, the Interviews screen and the other interview consumers (needs tasks 5–6)
  - [ ] 9.1 `lib/views/interviews.ts`: the `Interview` view type (`scheduledAt`, `durationMin`, `mode?`, interviewers, `prepStatus`, `"failed"`) and `toBoardStatus` (design.md table); `interview-board.tsx` takes interviews as props; three tabs as built; `cancelled` hidden; "Briefing" opens the prep page; "Start" disabled with "Available in the desktop app"; "No interviewer assigned" for owners and recruiters
  - [ ] 9.2 `interviews/page.tsx` on real data in the server component: Today, This week and To review stats; the "Next up" panel (claims and gaps only when the plan is readable); `ScheduleWidget` kinds from the workspace round types and items from real rows; the "Candidate notice: Sent with the invitation" tile removed
  - [ ] 9.3 Dashboard (`app/[workspace]/page.tsx`): schedule widget, to-review count and the "Briefing ready" meta from real rows; delete the `INTERVIEWS` demo export once nothing imports it (the other demo exports stay for their own specs)
  - [ ] 9.4 Candidate profile and drawer: "Next interview" from real rows; the profile's "Interviews" panel lists every interview, cancelled included; "Schedule interview" per application
  - [ ] 9.5 "Schedule interview" dialog (portal; planned duration prefilled from the round type; field errors from the API) from the board, the candidate drawer and the profile; reschedule and cancel
  - [ ] 9.6 Interview prep page `interviews/[interviewId]/page.tsx`: header (candidate, role, round, time, planned duration, interviewers, rubric version), "Start live session" unavailable; manual path (add, edit, reorder by keyboard, pin, delete, kind), "Add template questions", plan form (count and mix); source drawer from `context` and `GET …/cv` (no link to the Candidates or Roles screens for interviewers)
  - [ ] 9.7 Permission-denied state, hiring-manager view ("The plan is for interviewers"), dates in the viewer's locale
  - [ ] 9.8 Check at 1440 px and 390 px (UI screenshot hook); keyboard operable; no meaning by colour alone
  - Verify: `pnpm lint && pnpm typecheck`, then `node tests/e2e/capture-app.mjs .tmp/shots` and `node tests/e2e/capture-phone.mjs .tmp/phone`, screenshots reviewed against `ui.md`
  - _Requirements: 1.5, 2.9, 3.3, 5.4, 7.1, 7.2, 8.1, 8.5, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 15.1, 15.3, 15.4_

- [ ] 10. Prep workflows and agents (needs spec 02 tasks 1–7)
  - [ ] 10.1 Agent registry entries `interviews.coverage_analyst`, `interviews.question_writer`, `interviews.answer_guide` with every `AgentDefinition` field (description, input and output schemas, `tools: []`, `maxIterations: 1`, token and cost budget, timeout, `retry.maxAttempts: 2`, `permissions: []` because scheduled runs have no user); prompts `interview.prep.coverage`, `interview.prep.questions`, `interview.prep.guide` in `packages/ai/prompts/<id>/v1.md` with `untrusted` front matter for CV text, profile facts and earlier-round text; company rules in the stable prefix
  - [ ] 10.2 `interview.prep` graph in `packages/ai/src/workflows/interview-prep.ts` (design.md nodes 1–10): load through tenant-scoped repositories → coverage and claims (`{ factId, reason }`) → carry-over (code) → questions with kind → key points → validation and safety (task 8) → one constrained repair → templates when the classifier is down → persist; `RlsCheckpointSaver`, `thread_id = run.id`
  - [ ] 10.3 `interview.cv_analysis` graph (load, coverage and claims, validate, safety, analysis upsert); `PREP_NO_PROFILE` when the profile is gone
  - [ ] 10.4 `loadPolicy` with a default loader that returns `null` (must-haves from `job_requirements.priority`); rules passed to the question writer as company instructions; `generation.policyVersion`
  - [ ] 10.5 `persist`: one transaction, idempotent on `generation.workflowRunId`, merge with `mergePlanItems`, `generation` record (agents, prompts, policy version, dropped counts, `mixOff`), audit `plan.generated` with counts; register both workflows and the agents in `createAiRuntime`
  - [ ] 10.6 No profile → "No CV analysis" and questions from requirements and rubric only; carry-over from `carryOverItems`, else "Nothing from earlier rounds"; the workflows never change a stage, rate or compare; failure codes `PREP_*`
  - [ ] 10.7 Fake-provider tests: normal run with sources resolved; blocked question dropped; invalid source dropped; no profile; budget exceeded; repair attempt; retry without duplicates; "Generate more" adds the chosen number and keeps pinned and edited items; classifier down gives templates only; a failed run leaves the earlier plan unchanged; policy loader present (rules steer questions, version stored) and absent; injection CV changes nothing; logs and traces carry IDs and counts only; coverage-only analysis
  - Verify: `pnpm test --filter @ii/ai && pnpm test:integration --filter @ii/ai --filter @ii/worker`
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7, 4.8, 4.9, 4.10, 5.1, 5.2, 5.3, 5.5, 6.1, 6.2, 6.4, 6.5, 7.3, 7.7, 8.2, 8.6, 9.1, 9.2, 11.2, 12.5, 13.2, 13.3, 13.4, 14.4, 16.1, 16.2, 16.3, 16.4_

- [ ] 11. UI wiring: AI plan parts and the coverage panel (needs tasks 9–10)
  - [ ] 11.1 Prep page plan view: CV coverage (`strong`, `partial`, "No evidence in the CV"), claims to verify, gaps, carry-over, key points collapsed, "AI draft" / "Edited" / "Human" / "Template" / "Seeded" labels, `PrepStatus` with polling and the failure message
  - [ ] 11.2 "Generate plan", "Generate more" (number to add; disabled at 20 with a reason), "Regenerate plan" with a confirmation modal; all disabled with "AI is not configured" when AI is off
  - [ ] 11.3 Candidate profile and drawer "CV vs requirements" panel on the latest plan or analysis, replacing "Not analysed yet"; "Analyse CV against this role"; AI label; no score, percentage, ranking, sort or filter; hiring managers see "For interviewers"
  - [ ] 11.4 Check at 1440 px and 390 px (UI screenshot hook)
  - Verify: `pnpm lint && pnpm typecheck`, then `node tests/e2e/capture-app.mjs .tmp/shots` and `node tests/e2e/capture-phone.mjs .tmp/phone`, screenshots reviewed against `ui.md`
  - _Requirements: 4.7, 5.4, 7.2, 8.2, 8.3, 9.5, 10.4, 10.5, 11.1, 11.2, 11.3, 11.4, 11.5, 13.1_

- [ ] 12. Seed data, fixtures and evaluation (needs spec 02 tasks 1–7)
  - [ ] 12.1 Seed: default round types; synthetic interviews (scheduled, one cancelled) with the seed owner assigned; one plan with `generation.origin = 'seed'` and `origin = seed` items whose coverage, claims, gaps, questions and key points cite the seeded candidate's CV facts (quotes located in the seeded CV text); idempotent
  - [ ] 12.2 Recorded fixtures: a CV with an injection attempt, a CV with no usable facts, a role with no must-have requirements, a fully matching CV
  - [ ] 12.3 Eval suites per agent on hand-written, labelled data: `evals/datasets/interviews.coverage_analyst/v1.jsonl`, `interviews.question_writer/v1.jsonl`, `interviews.answer_guide/v1.jsonl`, baselines `evals/baselines/<agentId>.fixtures.json`; share of items with a valid source, share of must-haves with a coverage entry, share of questions passing safety; gate prompt changes on these numbers
  - [ ] 12.4 **⚠ paid call: ask first** One owner-approved `pnpm eval --live` run per agent to record quality numbers and generation time in `docs/kiro/dev-log.md`
  - Verify: `pnpm db:seed` twice → same counts; `pnpm eval --fixtures`; the owner confirms the dev-log entry for 12.4
  - _Requirements: 4.4, 6.5, 7.2, 14.4, 14.5_

- [ ] 13. End-to-end and exit gate
  - [ ] 13.1 Playwright (`AI_DISABLED=1`): schedule an interview → add a manual question and template questions → edit and pin a question → open the seeded interview → gaps, claims to verify and questions with source chips; a CV chip opens the CV at the span → the seeded candidate's profile shows the coverage panel; phone viewport (390 px) for the prep page
  - [ ] 13.2 Cross-workspace and permission checks over the journey (interviewer sees only assigned interviews; hiring manager sees no plan)
  - [ ] 13.3 Exit gate: a plan shows gaps, claims to verify and questions with citations (seeded plan in E2E; generation proven by the task 10.7 tests); run lint, typecheck, unit, integration in CI mode, format, licences, evals and e2e; CI green; report commands, results and known gaps
  - Verify: `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm licenses:check && pnpm eval --fixtures && pnpm test:e2e`
  - _Requirements: 1.4, 1.5, 3.3, 14.6, 14.7, exit gate_
