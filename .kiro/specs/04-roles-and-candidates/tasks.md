# Implementation Plan: Roles & Candidates (Phase 1)

Each task ends with its verification step; report exact commands and results. Tasks 1–10 don't need the AI engine; tasks 11–12 need spec 02 tasks 1–7. Tests never call a paid provider. Stop and ask before any task marked **⚠ decision**.

- [x] 0. **⚠ decision** Confirm D1 (default stages = the six the UI uses + Not selected, Withdrawn), D2 (no interviewer access in Phase 1) and D3 (hiring managers see assigned roles only)
  - Status (12 Nov 2026): the owner was asked and replied "continue" without changes, so D1–D3 are implemented as proposed. Stages are workspace configuration, so D1 can still change without code changes.
  - _Requirements: 1.2, 1.3, 10.1_

- [x] 1. Permissions and validation schemas
  - [x] 1.1 Add `roles.read`, `roles.manage`, `candidates.read`, `candidates.manage`, `pipeline.move` to `packages/shared` with the role map from design.md; update the snapshot test; add the new error codes
  - [x] 1.2 Zod schemas in `packages/validation`: role, requirements, rubric version, candidate, application, stage move, note, pipeline stages, `CandidateProfileData`
  - Status: done. Also `packages/shared/src/pipeline.ts` (default stages, role statuses, priorities, anchor levels) and `isLimitedToAssignedRoles()`. `pnpm --filter @ii/shared --filter @ii/validation test` → 13 + 20 passed (new: interviewer has no pipeline access, hiring manager reads/moves but can't manage, no demographic fields survive parsing, only http(s) links, profile facts need a CV span or an author); typecheck and lint clean.
  - Verify: `pnpm test --filter @ii/shared --filter @ii/validation`
  - _Requirements: 1.1, 1.2, 2.5, 6.1, 6.3, 8.5_

- [x] 2. Database schema, RLS and integrity
  - [x] 2.1 Drizzle schema for the 11 tables in design.md (enums, composite FKs, unique constraints, indexes)
  - [x] 2.2 Migration: tables, RLS policies, grants (`stage_changes` append-only), rubric lock triggers, default-stage backfill for existing workspaces
  - [x] 2.3 Insert default stages in `createWorkspace` (same transaction)
  - [x] 2.4 RLS integration tests for every new table; composite-FK cross-workspace rejection; rubric lock trigger; cascade on candidate delete
  - [x] 2.5 Property-based test (fast-check): random workspaces/records, each workspace lists only its own rows
  - Status: done (12 Nov 2026). 12 tables (the design's 11 plus `job_role_hiring_managers` split out), migrations `0005` (generated) and `0006` (RLS loop over all 12, minimal grants, lock triggers with SQLSTATE `KV001`, stage backfill). Design changes found while building: stages are **archived, not deleted** (`archived_at`), so stage history stays valid; profiles and notes are append-only too (no UPDATE/DELETE grant); rubric versions have no DELETE grant; the lock trigger allows deletes cascading from a parent (`pg_trigger_depth() > 1`), so deleting a workspace with locked rubrics still works (tested). The seed script also inserts default stages. `pnpm --filter @ii/database test:integration` → 41 passed (21 new: RLS on all 12 tables, cross-workspace FK rejection, non-member hiring manager rejected, append-only grants, stage order = `DEFAULT_STAGES`, migration backfill = `DEFAULT_STAGES`, used stage can't be removed, atomic stage move + derived counts, duplicate application, rubric lock on 4 kinds of change, workspace delete with a locked rubric, candidate delete cascade, hiring-manager visibility, fast-check property over 12 random multi-workspace runs); web integration 64/64 still pass.
  - Verify: `pnpm db:migrate && pnpm test:integration --filter @ii/database` (the migration hook also runs the isolation suite)
  - _Requirements: 4.3, 6.4, 9.3, 10.1, 14.1–14.3_

- [x] 3. Repositories (Scope only) for stages, roles, hiring managers, requirements, rubrics, candidates, documents, profiles, applications, stage changes, notes
  - Status: done. `repositories/{pipeline,roles,rubrics,candidates}.ts`; every query also filters on `workspace_id`; list functions take a `RoleVisibility` (`null` = all, IDs = hiring manager). Covered by the same suite (requirement IDs kept across reorder, latest-version competency counts, per-stage counts, document list without text or storage key, profile versions).
  - Verify: integration tests per repository (own workspace only)
  - _Requirements: 14.1_

- [x] 4. Platform additions
  - [x] 4.1 `packages/storage`: `putObject`, `getObject`, `deleteObject`, `deletePrefix` with key-scope checks; integration tests on SeaweedFS
  - [x] 4.2 `withApi` `rawBody` option (type and size checks, CSRF/auth/permission unchanged); unit tests; route-coverage test still passes
  - [x] 4.3 Transactional pg-boss enqueue from the web app (send through the workspace transaction); integration test: rollback → no job
  - Status: done. Storage integration 9 passed (incl. put/get/delete, prefix delete, out-of-scope keys refused). `withApi({ rawBody: { maxBytes, types } })` reads the body with a streaming size cap (413) and type check (415) after auth and CSRF; web unit 51 passed incl. route coverage. Job contract in `@ii/validation` (`JOBS`, strict ID-only `DocumentJobPayload`); `apps/web/src/server/jobs.ts` is a producer-only pg-boss (`supervise`/`schedule` off) and `enqueue(scope, …)` sends through `fromDrizzle(scope.tx, sql)` and refuses a payload for another workspace. Web integration 69 passed (5 new: commit → job, rollback → no job, cross-workspace payload refused, extra fields refused, restart idempotent). Lint, typecheck and format clean.
  - Verify: `pnpm test:integration --filter @ii/storage --filter @ii/web`
  - _Requirements: 7.2, 7.3, 7.5_

- [x] 5. Roles, requirements, rubrics and stages: services and API
  - [x] 5.1 Pipeline stages: list; owner update (rename, reorder, add; `STAGE_IN_USE` on removal of a used stage); audited
  - [x] 5.2 Roles: list (with derived counts and hiring-manager scoping), create, get, update incl. hiring managers; audited
  - [x] 5.3 Requirements: replace ordered list keeping IDs; audited
  - [x] 5.4 Rubric: get latest + versions, save draft competencies, publish, new version from latest; `RUBRIC_LOCKED`
  - [x] 5.5 Add every route to the tenant-isolation suite; hiring-manager scoping tests
  - Status: done. Services `server/services/{visibility,pipeline,roles,rubrics}.ts`, view types `lib/views/roles.ts`, 8 route files (10 handlers) per design.md. Rules settled while building: stages left out of a PUT are archived (only if empty), existing stage keys never change and archived keys can't be reused; hiring managers must be members with the hiring-manager role (400 otherwise); only the latest unlocked **draft** rubric version can change, one open draft per role, publishing needs ≥ 1 competency; the KV001 trigger error maps to `RUBRIC_LOCKED`. Audit metadata carries field names and counts only (`role.created`, `role.updated`, `role.requirements_updated`, `rubric.version_created`, `rubric.draft_saved`, `rubric.published`, `pipeline.stages_updated`). Bug caught by the tests: the card counts leaked the repository's `roleId` into the view. Batched card queries (`listRequirementsForRoles`, `latestRubricVersions`). `pnpm --filter @ii/web test:integration` → 125 passed (16 new in `roles.int.test.ts`, isolation suite now covers 19 handlers); database integration 41 passed; lint, typecheck, unit and format clean.
  - Verify: `pnpm test:integration --filter @ii/web`
  - _Requirements: 1.3–1.4, 2.1–2.5, 3.1–3.3, 4.1–4.4, 10.6_

- [x] 6. Candidates, applications and pipeline: services and API
  - [x] 6.1 Candidates: list rows (filters, search, pagination, scoping), create (+ optional application), get detail, update, delete (rows cascade; files deleted after commit); audited with IDs only
  - [x] 6.2 Applications: create (first active stage; `DUPLICATE_APPLICATION`)
  - [x] 6.3 Stage move: application + stage change + audit in one transaction; `STAGE_UNCHANGED`; a test asserts the service is only imported by the HTTP route
  - [x] 6.4 Notes and timeline (candidate added, applications, stage changes, documents, profile reviews, notes)
  - [x] 6.5 Isolation suite + hiring-manager scoping tests for every route
  - Status: done. Services `server/services/{candidates,applications,stage-moves,timeline}.ts`, view types `lib/views/candidates.ts`, 6 route files (9 handlers) incl. a `candidates/:id/timeline` GET the drawer needs (not in the design table; added there). Rules: the stage-move service locks the application row, refuses archived/unknown stages (404) and the current stage (409); a static test walks `apps/`, `packages/` and `evals/` and fails if anything but the stage route imports `services/stage-moves` or anything but that service calls `moveApplicationStage` (Req 10.3). Hiring managers see only applications on their roles, never candidates without an application. Deleted candidates' files are removed in `afterCommit`. Profile JSON is re-validated on read. Found while testing: rows written in one transaction share `now()`, so timeline ties are ordered by event kind. `pnpm --filter @ii/web test:integration` → 173 passed (13 new in `candidates.int.test.ts`; isolation suite now 28 handlers, the body can carry B's IDs so "A's workspace + B's role/candidate in the body" is covered too); lint, typecheck, unit, format clean.
  - Verify: `pnpm test:integration --filter @ii/web`
  - _Requirements: 6.1–6.4, 9.1–9.4, 10.2–10.4, 11.1–11.3_

- [x] 7. CV upload and text extraction
  - [x] 7.1 Licence-check and add the PDF and DOCX extraction libraries (pinned)
  - [x] 7.2 Upload route: magic bytes, size, checksum, `putObject`, document row + audit + `cv.extract` job in one transaction; cleanup on failure
  - [x] 7.3 Signed-URL route for viewing the original (≤ 15 min, audited)
  - [x] 7.4 Worker `cv.extract`: idempotent, normalised text stored, safe error codes, no content in logs
  - [x] 7.5 Fixtures: synthetic PDF and DOCX CVs, a renamed text file, a PDF with no text; integration test route → storage → job → extracted text
  - Status: done. **Library change from the design:** PDF via `unpdf` 2.1.0 (MIT, bundles pdf.js) as planned, but DOCX via `fflate` 0.8.3 (MIT, no dependencies) plus our own WordprocessingML paragraph reader instead of `mammoth`: mammoth pulls in `jszip` (MIT OR GPL-3.0) and `pako` (MIT AND Zlib, Zlib not on the allow-list) and does far more than plain-text extraction needs. `pnpm licenses:check` → passed (128 packages). Fixtures are **generated in code** (`@ii/shared/testing/cv-fixtures`: a hand-built PDF, a stored-ZIP DOCX, a text-free PDF), so no binaries live in git. Shared CV rules in `@ii/shared/files` (types, 10 MB, magic bytes, safe file names). Queue retry settings live in the job contract (`JOB_QUEUE_OPTIONS`) because pg-boss keeps the first `createQueue` caller's options (`ON CONFLICT DO NOTHING`) and both web and worker create the queues. The worker now requires the storage env vars. Signed view links last 5 minutes. Pre-push review fixes (13 Nov): a document can't stay `extracting` (job's own retry limit, any error on the last attempt marks it failed, crashed/expired attempts land in the `cv.extract.failed` dead letter queue which marks it failed; queue settings re-applied with `updateQueue` at worker start); deleting a candidate enqueues `candidate.files.delete` in the same transaction and the worker deletes the whole candidate folder with retries. Follow-up: run PDF parsing in a worker thread with a time limit. A failed COMMIT no longer leaves the stored file behind: `withApi` gained `onRollback` (runs when the handler throws **or** the COMMIT fails), and the upload registers the file deletion there before writing it (tested with a deferred constraint that only fails at COMMIT). Tests: worker unit 7 (extraction), worker integration 10 (PDF and DOCX extracted, `no_text`, `content_mismatch`, idempotent re-run, storage retry then `storage_unavailable` on the last attempt, other-workspace payload ignored by RLS, no CV text in logs); web integration 189 (8 new in `documents.int.test.ts`: private storage + checksum + job + audit, DOCX, 415/413 without storing, 403 for hiring managers, cleanup on failure, signed link fetches the original and is audited, cross-candidate 404, files removed after candidate delete; isolation suite now 30 handlers incl. the raw-body upload).
  - Verify: `pnpm test:integration --filter @ii/web --filter @ii/worker`
  - _Requirements: 7.1–7.5, 8.1–8.3_

- [x] 8. Roles screens
  - [x] 8.1 `RolesGrid` and the Roles page on real data (props from the server component), real stats; delete unused demo exports
  - [x] 8.2 Role detail page: Overview (`RoleForm`, `RequirementsEditor`, hiring managers) and Rubric (`RubricEditor`, versions, publish); "New role"
  - [x] 8.3 Check at 1440 px and 390 px (UI screenshot hook)
  - Status: done. Roles page loads `listRoleCards` in the server component; tabs and search are `?status=`/`?q=` (debounced, server-filtered); stats and the "Hiring insights" gauge come from real counts (share of applicants past the first stage; legend = top three roles by applicants). Each card is a stretched link to the new `roles/[roleId]` page; the applicants pill links to the role's candidates. Role page: header with counts, Overview (description, hiring managers, `RequirementsEditor` with keyboard move up/down) and Rubric (`RubricEditor`: start, edit the latest unlocked draft, save, publish, new version, version list; read-only when published/locked or without `roles.manage`). "Draft with AI" is left out until task 11 rather than shown inert. New shared pieces: `components/app/forms.tsx` (portal `Dialog`, inputs at 16 px on phones), `api()` now returns validation `details` so forms show field errors.
  - Verify: `pnpm lint && pnpm typecheck`, screenshots reviewed against `ui.md`
  - _Requirements: 2.3–2.4, 4.5, 12.1–12.4_

- [x] 9. Candidates screens
  - [x] 9.1 Candidates list on real rows with URL-driven tabs, search, role filter, pagination; "Add candidate"
  - [x] 9.2 Drawer: real overview, honest Ratings empty state, real Activity, "Move stage" + note
  - [x] 9.3 Profile: real about/experience/skills with sources and the AI label, CV panel (upload, status, view original), applications with "Move stage", requirements "Not analysed yet", "Not scored", notes
  - [x] 9.4 `StageStepper` and `StageChip` driven by workspace stages; closed outcomes as chips
  - [x] 9.5 Links from dashboard/interviews/reports into candidates go to the list search
  - [x] 9.6 Check at 1440 px and 390 px
  - Status: done. List: rows from `listCandidates`, tabs from the workspace's stages (`?stage=`), search (`?q=`), role chip (`?role=`), real pagination; header stats from stage counts; "Applying ratio" = applications in the last 7 days vs the 7 before (new repository function). Drawer fetches the candidate and timeline when opened; Overview shows profile skills/summary and experience years (derived in code, `lib/views/profile.ts`, unit-tested), Ratings shows "Not scored yet", Activity the real timeline; "Move stage" opens a radio-list dialog with an optional note. Profile: facts show their source on hover ("From the CV: …" or "Added by a person"), the "AI-generated, not reviewed" label for unreviewed AI profiles, CV panel (upload as raw body, live status with auto-refresh while extracting, safe failure messages, "View original" via a signed link), applications with "Move stage", "CV vs requirements" lists the role's requirements as "Not analysed yet", Score "Not scored", Interviews empty, Activity with a note form. `StageStepper` takes the workspace's active + hired stages (dates from the timeline, days from `stageChangedAt`); closed outcomes show as a chip. `StageChip` takes `{ label, kind, position }`. Dashboard/interview links go to `/candidates?q=<name or role>` (`lib/links.ts`). Demo exports removed: `STAGES`, `stageLabel`, the `Stage` export; `Score` moved to `lib/views/score.ts`. Capture scripts find the seeded profile and role through the lists (real IDs are UUIDs). Screens checked at 1440 px and 390 px: frosted panels, no shadows, no overflow, tab bar on phones. Clicked through with a throwaway Playwright script (new role with a field error, requirements, rubric draft → publish, add candidate, CV upload → "Text extracted" by the running worker, move stage with note, add note, view original through a signed URL); its test records were deleted afterwards.
  - Verify: `pnpm lint && pnpm typecheck`, screenshots reviewed against `ui.md`
  - _Requirements: 8.9, 10.5, 11.1, 12.1–12.6_

- [x] 10. Seed data: synthetic Northwind roles, rubrics, candidates, applications, stage history and seeded profiles; idempotent
  - Status: done. `scripts/seed-data/{roles-candidates,seed-pipeline}.ts`: 7 roles (requirements, published rubrics except the draft role, the hiring manager assigned to two roles), 13 fictional candidates incl. one "Not selected", back-dated applications with stage history, profiles `origin = seed` with facts "added by" the recruiter. History is written with a new repository function `insertApplicationWithHistory`, which creates an application that already has a past; it never moves an existing one, so the human-only stage rule (and its static test) still holds. `pnpm db:seed` → "+7 roles, +13 candidates", second run → "+0 roles, +0 candidates".
  - Verify: `pnpm db:seed` twice → same counts; screens show the seeded data
  - _Requirements: 13.1–13.3_

- [x] 11. AI rubric drafting (needs spec 02 tasks 1–7)
  - [x] 11.1 `rubric-drafter` agent + prompt + safety + sources; "Draft with AI" route and button; budget/provider errors shown clearly
  - [x] 11.2 Fake-provider tests (normal, blocked competency, invalid sources, budget exceeded); eval fixtures
  - Status: done. `rubric.draft` is a workflow (`packages/ai/src/workflows/rubric-draft.ts`, prompt `prompts/rubric.draft/v1.md`) run by the worker's `ai.workflow.run` job; the web route `POST …/roles/[roleId]/rubric/draft-with-ai` only starts it through `@ii/ai/start` (202, or 200 when a run is already going), so no model call happens in a request. Each competency needs at least one valid source: requirement IDs must belong to the role, job-description quotes must be found in the description (`locateQuote`, code computes the span). Competencies pass the safety filter in "report" context (blocklist, then the `small` classifier, fail closed). The result is a new draft version with `origin = ai`; it is never published or locked. Refused with clear errors: person's draft open (`RUBRIC_DRAFT_EXISTS`), nothing to draft from, AI off (`AI_NOT_CONFIGURED`, 503), budget used up (`AI_BUDGET_EXCEEDED`, 429), run already going (`AI_BUSY`). The rubric editor shows the run, the AI label and each competency's sources; a manual save keeps sources that still fit. Visibility is checked before the AI switch, so another workspace's role is 404 either way (caught by the isolation suite). Tests: `workflows.int.test.ts` (normal with sources resolved, blocked competency, nothing usable / person's draft, budget + permission), `apps/web/test/rubric-ai.int.test.ts` (5), roles AI-off 503, isolation entry. Eval suite `rubric` on hand-written, labelled fixtures `evals/datasets/roles.rubric_drafter/v1.jsonl`.
  - _Requirements: 5.1–5.6_

- [x] 12. AI CV parsing and review (needs spec 02 tasks 1–7)
  - [x] 12.1 `cv-parser` agent + prompt; worker `cv.parse` with checksum cache and grounding
  - [x] 12.2 Profile review UI: edit/confirm facts, new reviewed version, "added by" labels
  - [x] 12.3 Fake-provider tests incl. unmatched quotes dropped and the injection fixture; eval fixtures
  - Status: done. After text extraction the worker starts the `cv.parse` workflow (prompt `prompts/cv.parse/v1.md`). The model quotes; code finds each quote in the CV and stores the CV slice as the fact text (short names are kept only if the slice contains them); facts that can't be found are dropped, and personal details are dropped with the blocklist. A file with the same checksum in the workspace reuses the existing AI profile without a model call, and a document is never parsed twice. Checkpoints are deleted when a run ends; deleting a candidate deletes their parse runs. Profile review: a "Review profile" dialog edits/removes/adds facts and saves a new reviewed version (`PUT …/candidates/[candidateId]/profile`, version lock, needs `candidates.manage`); CV sources are kept, hand-made CV citations are refused, new facts are "Added by" the reviewer; the page shows "Reviewed by" and the CV panel shows the analysis state. Tests: `workflows.int.test.ts` (unmatched quotes and personal details dropped, injection fixture, checksum reuse, no text), `apps/worker/test/cv-parse.int.test.ts` (upload → sourced AI profile + run cost; same file → copy without a model call), `apps/web/test/profile-review.int.test.ts` (3), isolation entry. Eval suite `cv` on hand-written, labelled fixtures `evals/datasets/candidates.cv_parser/v1.jsonl`.
  - _Requirements: 8.4–8.9_

- [x] 13. End-to-end and exit gate
  - [x] 13.1 Playwright: create role → requirements → rubric → add candidate with a CV → extracted CV visible → move stage → timeline shows it (desktop and phone)
  - [x] 13.2 Exit gate: role + rubric + candidate with a parsed CV (sources visible) in a pipeline; full test suite; CI green
  - Status: 13.1 done. `tests/e2e/roles-candidates.spec.ts`, two serial tests. Desktop: a new owner creates a role (dialog), two requirements (one switched to nice-to-have), starts a rubric, adds a competency with all four anchors, saves and publishes; adds a candidate who applies to the role; uploads the synthetic CV PDF (`makePdf(SAMPLE_CV_LINES)` from `@ii/shared`); the worker extracts it and the panel refreshes to "Text extracted"; moves the stage with a note; the timeline shows "Applied to …", the CV upload, "Applied → Screening" and the note. Phone (390 px, touch): signs in, the profile has the tab bar and no horizontal overflow, moves Screening → Interview in the bottom-sheet dialog, the published rubric is readable. `pnpm dev:e2e` now starts the web app and the worker directly with `AI_DISABLED=1` (new switch in `aiOptionalEnv`, `aiConfigured()` used by web and worker, unit-tested), so E2E never calls OpenAI even with a key in `.env`. The warm-up compiles the journey's pages and routes. CI's e2e job now starts SeaweedFS, creates the bucket and starts the worker. Local: `pnpm test:e2e` → 4 passed (keyboard, journey ×2, smoke). 13.2: the full local suite is green (lint, typecheck, unit, integration in CI mode, format, licences, evals), and CI run 9 on `4486021` passed every job, including the new e2e job (15 Nov 2026). The AI-parsed profile with CV sources is covered by `apps/worker/test/cv-parse.int.test.ts` on the fake provider, not by E2E (AI is off there by design).
  - Verify: report commands, results and known gaps
  - _Requirements: 14.4–14.5, exit gate_

- [ ] 14. Reliable CV reading: quality check and OCR fallback (added 15 Nov 2026, ADR-024)
  - [ ] 14.1 Synthetic CV test set in `packages/shared/src/testing/cv-fixtures.ts` (two-column, design-tool style, garbled text, scanned, photographed, DOCX) and a baseline run of today's extractor on it
  - [ ] 14.2 Text quality check in the worker (code only); `text_source` and quality result on the document; migration
  - [ ] 14.3 `vision` tier in the model config and price table; OCR step in `cv.extract` (page rendering, gateway call, validation, page and spend caps, ledger); recorded-fixture tests including a prompt-injection page
  - [ ] 14.4 CV panel: "Text read with OCR" note and specific failure reasons
  - [ ] 14.5 Eval suite `cv.ocr` (facts found per format) on fixtures; one owner-approved live run (⚠ paid call: ask first)
  - Verify: `pnpm --filter @ii/worker test`, `pnpm test:integration` (CI mode), `pnpm eval --fixtures`, `pnpm lint && pnpm typecheck`
  - _Requirements: 15.1–15.6_
