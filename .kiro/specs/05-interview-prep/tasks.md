# Implementation Plan: Interview Prep (Phase 2)

Each task ends with its verification step; report exact commands and results. Tasks 1–8 and 10 don't need the AI engine; tasks 9 and 11 need spec 02 tasks 1–7. Tests never call a paid provider. Stop and ask before any task marked **⚠ decision**. Tick a box only after its Verify line has run.

- [ ] 0. **⚠ decision** Confirm D1 (round types: Screening, Technical, Behavioural, Final), D2 and D3 (who schedules, who reads plans; hiring managers see no plan content), D4 (default 8 questions, range 3–20), D6 ("Generate more" keeps pinned, edited, human and deleted items; "Regenerate plan" is separate and asks first) and D8 (an interview uses the latest published rubric version; a role without one can't be scheduled)
  - Also confirm with the owner how this spec's `interviews` table and statuses line up with spec 06 (`scheduled` and `cancelled` here; later statuses added there, Req 2.4).
  - _Requirements: 1.2, 2.1, 2.2, 2.4, 3.3, 8.1, 8.2_

- [ ] 1. Permissions and validation schemas
  - [ ] 1.1 Add `interviews.read`, `interviews.manage` and `plans.edit` to `packages/shared` with the role map from design.md (interviewers limited to their own interviews, hiring managers read without plan content); update the snapshot test; add the new error codes in the existing UPPER_SNAKE style
  - [ ] 1.2 Zod schemas in `packages/validation`: schedule and reschedule interview, interview note (≤ 1,000 characters), plan form (count 3–20, mix), plan item (question, key points, `SourceRef`, `origin`, `pinned`), plan edit with revision, plan status; reuse `ProfileFact` for CV fact IDs
  - [ ] 1.3 Round types as workspace configuration with the D1 defaults (no hard-coded list in screens)
  - [ ] 1.4 Unit tests: permission map, interviewer limited to assigned interviews, hiring manager has no `plans.edit`, count and mix limits, notes length, unknown fields rejected
  - Verify: `pnpm test --filter @ii/shared --filter @ii/validation`
  - _Requirements: 1.1, 1.2, 2.1, 7.2, 7.5, 8.1, 9.1, 14.1_

- [ ] 2. Database schema, RLS and integrity
  - [ ] 2.1 Drizzle schema for `interviews`, `interview_participants`, `interview_plans` and the plan item table (design.md), with enums, composite FKs on workspace (application, rubric version, user), unique `(interview_id, user_id)`, indexes
  - [ ] 2.2 Migration `0012`: tables, RLS policies, minimal grants, a trigger that rejects a `rubric_version_id` change once the interview has plan questions or a status other than `scheduled`, and the rubric-version lock when an interview is created (same transaction)
  - [ ] 2.3 Interview and plan content visibility enforced in policies and repositories (D3), not only in the UI
  - [ ] 2.4 Cascade from candidate delete to interviews, participants, plans and analyses; deletable interview only before it starts
  - [ ] 2.5 Integration tests: RLS on every new table; cross-workspace FK rejection (application, rubric version, interviewer); rubric lock trigger; double assignment rejected; migration re-applies cleanly and leaves spec 04 data untouched; cascade on candidate delete
  - [ ] 2.6 Property-based test (fast-check): random workspaces and interviews, each workspace lists only its own rows
  - Verify: `pnpm db:migrate && pnpm test:integration --filter @ii/database`
  - _Requirements: 2.2, 2.3, 2.6, 3.1, 12.1–12.3, 12.6, 14.2, 14.3_

- [ ] 3. Repositories (Scope only) for interviews, participants, plans and plan items
  - [ ] 3.1 Interview repository: create with participants, list for a viewer (visibility rules), get, reschedule, cancel, delete before start
  - [ ] 3.2 Plan repository: get current plan, create run record, replace AI items, add human item, edit, reorder, pin, soft delete, revision check
  - [ ] 3.3 Merge rule for "Generate more": keep pinned, edited, human-added and deleted items, no repeat of a normalised text or the same target and source, cap 20; pure function with unit tests
  - [ ] 3.4 Code-built template questions (one per uncovered must-have, one per claim), labelled "Template"; pure function with unit tests
  - [ ] 3.5 Integration tests per repository (own workspace only; interviewer sees only assigned interviews; hiring manager gets no plan content)
  - Verify: `pnpm test --filter @ii/database --filter @ii/web && pnpm test:integration --filter @ii/database`
  - _Requirements: 1.3, 2.5, 3.1, 7.2, 7.3, 7.5, 7.6, 7.7, 8.2, 8.3, 8.5, 12.1, 14.1, 14.2_

- [ ] 4. Scheduling: services and API
  - [ ] 4.1 Services: schedule (latest published rubric version, lock in the same transaction, closed-stage refusal with 409, role without a published version refused), reschedule, assign and unassign interviewers, cancel (keeps the plan), delete before start; none of them changes the application's stage
  - [ ] 4.2 Routes under `/api/v1/workspaces/[workspaceId]/…` built with `withApi`: list and create interviews, get, update, cancel, delete; audit `interview.scheduled`, `interview.updated`, `interview.cancelled` with IDs only
  - [ ] 4.3 Add every route to the tenant-isolation suite (workspace A with B's IDs gets 404, including B's IDs inside the body); scoping tests for interviewer and hiring manager
  - [ ] 4.4 A static test that nothing in `apps/`, `packages/` or `evals/` calls the stage-move service from scheduling code
  - Verify: `pnpm test:integration --filter @ii/web`
  - _Requirements: 1.1–1.4, 2.1–2.8, 3.3, 12.3, 12.4, 14.1, 14.2_

- [ ] 5. Plan editing: services and API
  - [ ] 5.1 Services: add, edit, reorder, pin and unpin, soft delete, edit key points; blocked text refused with a clear message (safety filter, task 7 supplies the filter, use the deterministic blocklist until then); revision check returns 409 with the current plan
  - [ ] 5.2 Routes: get plan (with status), patch items, reorder; audit `plan.edited` with counts and IDs only
  - [ ] 5.3 AI values and human values stored apart (`ai_*`, edited fields, `edited_by/at`, `origin`); the AI path can't set `pinned`, delete or overwrite a human value (test)
  - [ ] 5.4 Isolation suite entries; hiring manager gets "The plan is for interviewers" and no content; plan content absent from audit metadata
  - Verify: `pnpm test:integration --filter @ii/web`
  - _Requirements: 1.4, 3.1–3.3, 6.6, 7.1–7.7, 9.4, 12.4, 14.1, 14.2_

- [ ] 6. Platform additions for the prep job
  - [ ] 6.1 Register `interview.prep` in `WORKFLOW_SPECS` (IDs-only input, budget, concurrency limit) and in the job contract; enqueue from the web app in the same transaction as the interview or the "Generate plan" request
  - [ ] 6.2 `aiConfigured()` guard in services: with AI off, no job is queued and the API answers `AI_NOT_CONFIGURED` (503); scheduling, manual questions and the template fallback still work
  - [ ] 6.3 Integration tests: rollback → no job; payload for another workspace refused; extra fields refused; AI off → no model call
  - Verify: `pnpm test:integration --filter @ii/web --filter @ii/worker`
  - _Requirements: 4.1, 4.6, 13.1, 13.2, 13.4, 14.2_

- [ ] 7. Planner safety and source validation (code only, no model)
  - [ ] 7.1 Source validator: checks `SourceRef` kinds (`cv`, `requirement`, `competency`, `previous_plan`) against the workspace, finds CV quotes with `locateQuote`, drops unknown or cross-workspace IDs and unmatched quotes; an item without a valid source is dropped, except a `none` coverage entry that cites its requirement
  - [ ] 7.2 Plan validator: question ≤ 30 words, why ≤ 20 words, 3–4 key points of ≤ 25 words each with a source (fewer than 3 valid → "Key points unavailable"), must-haves first, each question names its target
  - [ ] 7.3 Safety pass over questions, key points and claims: deterministic blocklist and classifier, fail closed (classifier down → only template questions); a CV fact about a protected trait never becomes a claim; counts and reason codes recorded, content never logged
  - [ ] 7.4 Unit tests for every drop rule; property tests (fast-check): every kept item has a valid source, protected-topic questions are always blocked
  - Verify: `pnpm test --filter @ii/ai`
  - _Requirements: 5.1–5.3, 5.5, 6.1–6.4, 6.7, 8.4, 9.1–9.3, 14.1, 14.3_

- [ ] 8. UI wiring: scheduling and the Interviews screen (needs tasks 4–5; AI parts wait for task 9)
  - [ ] 8.1 Interviews screen on real data in a server component; map real statuses into the existing screen types (no new statuses); groups without data show honest empty states; delete the unused demo exports
  - [ ] 8.2 "Schedule interview" dialog from the Interviews screen and from an application in the candidate drawer and profile (portal dialog, field errors from the API); reschedule and cancel
  - [ ] 8.3 Interview prep page: header, interviewers, round, rubric version, "Start live session" shown as unavailable ("Available in the desktop app"); plan area with the manual path (add, edit, reorder by keyboard, pin, delete) and the template fallback; plan form (count and mix)
  - [ ] 8.4 Permission-denied state, hiring-manager view ("The plan is for interviewers"), dates in the viewer's locale
  - [ ] 8.5 Check at 1440 px and 390 px (UI screenshot hook); keyboard operable; no meaning by colour alone
  - Verify: `pnpm lint && pnpm typecheck`, screenshots reviewed against `ui.md`
  - _Requirements: 1.5, 3.3, 3.4, 7.1, 7.2, 8.1, 8.5, 10.1–10.6_

- [ ] 9. Prep workflow and agent (needs spec 02 tasks 1–7)
  - [ ] 9.1 Agent registry entries for the planner steps (coverage and claims, question writer, answer guide): version, tier, budget, timeout, `retry.maxAttempts` ≥ 1, Zod output schema, three prompts (`interview.prep.coverage`, `interview.prep.questions`, `interview.prep.guide`) in `packages/ai/prompts/<id>/v1.md`, one per agent (design.md); CV and earlier-round text passed as data
  - [ ] 9.2 `interview.prep` workflow in `packages/ai/src/workflows/`: tenant-scoped read tools (requirements, rubric version, latest profile with spans, earlier plans of the application) → coverage, claims and gaps → carry-over (code) → questions with key points → source and safety validation (task 7) → one constrained repair → store plan; checkpoints with `RlsCheckpointSaver`, `thread_id = run.id`
  - [ ] 9.3 Idempotent and retryable: one plan per interview and inputs, no duplicate questions on retry; plan status `queued`, `generating`, `ready`, `failed` with safe reason codes; an earlier plan stays unchanged on failure; budget used up → clear message
  - [ ] 9.4 No profile → "No CV analysis" and questions from requirements and rubric only; carry-over from the earlier plan's questions not marked asked, else "Nothing from earlier rounds"; the workflow never changes a stage, rates or compares
  - [ ] 9.5 Routes: "Generate plan", "Generate more" (count and mix stored on the plan), "Regenerate plan" (confirmation, replaces only unpinned, unedited AI questions), "Analyse CV against this role" (coverage step only, no interview); audit; isolation entries
  - [ ] 9.6 Fake-provider tests: normal run with sources resolved, blocked question dropped, invalid source dropped, no profile, budget exceeded, repair attempt, retry without duplicates, "Generate more" keeps pinned and edited items, injection CV changes nothing
  - Verify: `pnpm test --filter @ii/ai && pnpm test:integration --filter @ii/ai --filter @ii/web --filter @ii/worker`
  - _Requirements: 4.1–4.10, 5.1–5.3, 5.5, 6.1–6.5, 7.3, 7.7, 8.2, 8.3, 8.6, 9.1–9.3, 11.2, 12.5, 13.2–13.4, 14.2, 14.4_

- [ ] 10. UI wiring: plan and coverage (needs tasks 8–9)
  - [ ] 10.1 Prep page plan view: CV coverage (`strong`, `partial`, "No evidence in the CV"), claims to verify, gaps, questions with source chips, key points collapsed under each question, carry-over, "AI draft" and "Template" labels, generation status and failure message
  - [ ] 10.2 Source chips: a CV source opens the CV text at the matched span; a requirement or competency source opens that item on the role
  - [ ] 10.3 "Generate plan", "Generate more" (disabled at 20 with a reason), "Regenerate plan" with confirmation; all disabled with "AI is not configured" when AI is off
  - [ ] 10.4 Candidate profile and drawer "CV vs requirements" panel on the latest plan or analysis, replacing "Not analysed yet"; "Analyse CV against this role"; AI label; no score, percentage or ranking; hiring managers see "for interviewers"
  - [ ] 10.5 Check at 1440 px and 390 px (UI screenshot hook)
  - Verify: `pnpm lint && pnpm typecheck`, screenshots reviewed against `ui.md`
  - _Requirements: 5.4, 7.2, 8.3, 9.4, 9.5, 10.4, 10.5, 11.1–11.4, 13.1_

- [ ] 11. Seed data, fixtures and evaluation (needs spec 02 tasks 1–7)
  - [ ] 11.1 Seed: synthetic interviews (scheduled, one cancelled) with assigned interviewers and a plan on the fake provider's recorded output; idempotent
  - [ ] 11.2 Recorded fixtures: a CV with an injection attempt, a CV with no usable facts, a role with no must-have requirements, a fully matching CV
  - [ ] 11.3 Eval suite `interview.prep` on hand-written, labelled data in `evals/datasets/`: share of items with a valid source, share of must-have requirements with a coverage entry, share of questions passing safety, generation time; gate prompt changes on these numbers
  - Verify: `pnpm db:seed` twice → same counts; `pnpm eval --fixtures`
  - _Requirements: 4.4, 6.5, 14.4, 14.5_

- [ ] 12. End-to-end and exit gate
  - [ ] 12.1 Playwright: schedule an interview → generate a plan on the fake provider (or a seeded plan when AI is off, as for spec 04) → edit and pin a question → "Generate more" keeps both → candidate profile shows the coverage panel; phone viewport (390 px) for the prep page
  - [ ] 12.2 Cross-workspace and permission checks over the whole journey (interviewer sees only assigned interviews; hiring manager sees no plan)
  - [ ] 12.3 Exit gate: a plan shows gaps, claims to verify and questions with citations; run lint, typecheck, unit, integration in CI mode, format, licences, evals and e2e; CI green; report commands, results and known gaps
  - Verify: `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm licenses:check && pnpm eval --fixtures && pnpm test:e2e`
  - _Requirements: 1.4, 1.5, 3.3, 14.6, 14.7, exit gate_
