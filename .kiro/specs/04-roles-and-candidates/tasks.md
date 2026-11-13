# Implementation Plan: Roles & Candidates (Phase 1)

Each task ends with its verification step; report exact commands and results. Tasks 1–10 don't need the AI engine; tasks 11–12 need spec 02 tasks 1–7. Tests never call a paid provider. Stop and ask before any task marked **⚠ decision**.

- [ ] 0. **⚠ decision** Confirm D1 (default stages = the six the UI uses + Not selected, Withdrawn), D2 (no interviewer access in Phase 1) and D3 (hiring managers see assigned roles only)
  - _Requirements: 1.2, 1.3, 10.1_

- [ ] 1. Permissions and validation schemas
  - [ ] 1.1 Add `roles.read`, `roles.manage`, `candidates.read`, `candidates.manage`, `pipeline.move` to `packages/shared` with the role map from design.md; update the snapshot test; add the new error codes
  - [ ] 1.2 Zod schemas in `packages/validation`: role, requirements, rubric version, candidate, application, stage move, note, pipeline stages, `CandidateProfileData`
  - Verify: `pnpm test --filter @ii/shared --filter @ii/validation`
  - _Requirements: 1.1, 1.2, 2.5, 6.1, 6.3, 8.5_

- [ ] 2. Database schema, RLS and integrity
  - [ ] 2.1 Drizzle schema for the 11 tables in design.md (enums, composite FKs, unique constraints, indexes)
  - [ ] 2.2 Migration: tables, RLS policies, grants (`stage_changes` append-only), rubric lock triggers, default-stage backfill for existing workspaces
  - [ ] 2.3 Insert default stages in `createWorkspace` (same transaction)
  - [ ] 2.4 RLS integration tests for every new table; composite-FK cross-workspace rejection; rubric lock trigger; cascade on candidate delete
  - [ ] 2.5 Property-based test (fast-check): random workspaces/records, each workspace lists only its own rows
  - Verify: `pnpm db:migrate && pnpm test:integration --filter @ii/database` (the migration hook also runs the isolation suite)
  - _Requirements: 4.3, 6.4, 9.3, 10.1, 14.1–14.3_

- [ ] 3. Repositories (Scope only) for stages, roles, hiring managers, requirements, rubrics, candidates, documents, profiles, applications, stage changes, notes
  - Verify: integration tests per repository (own workspace only)
  - _Requirements: 14.1_

- [ ] 4. Platform additions
  - [ ] 4.1 `packages/storage`: `putObject`, `getObject`, `deleteObject`, `deletePrefix` with key-scope checks; integration tests on SeaweedFS
  - [ ] 4.2 `withApi` `rawBody` option (type and size checks, CSRF/auth/permission unchanged); unit tests; route-coverage test still passes
  - [ ] 4.3 Transactional pg-boss enqueue from the web app (send through the workspace transaction); integration test: rollback → no job
  - Verify: `pnpm test:integration --filter @ii/storage --filter @ii/web`
  - _Requirements: 7.2, 7.3, 7.5_

- [ ] 5. Roles, requirements, rubrics and stages: services and API
  - [ ] 5.1 Pipeline stages: list; owner update (rename, reorder, add; `STAGE_IN_USE` on removal of a used stage); audited
  - [ ] 5.2 Roles: list (with derived counts and hiring-manager scoping), create, get, update incl. hiring managers; audited
  - [ ] 5.3 Requirements: replace ordered list keeping IDs; audited
  - [ ] 5.4 Rubric: get latest + versions, save draft competencies, publish, new version from latest; `RUBRIC_LOCKED`
  - [ ] 5.5 Add every route to the tenant-isolation suite; hiring-manager scoping tests
  - Verify: `pnpm test:integration --filter @ii/web`
  - _Requirements: 1.3–1.4, 2.1–2.5, 3.1–3.3, 4.1–4.4, 10.6_

- [ ] 6. Candidates, applications and pipeline: services and API
  - [ ] 6.1 Candidates: list rows (filters, search, pagination, scoping), create (+ optional application), get detail, update, delete (rows cascade; files deleted after commit); audited with IDs only
  - [ ] 6.2 Applications: create (first active stage; `DUPLICATE_APPLICATION`)
  - [ ] 6.3 Stage move: application + stage change + audit in one transaction; `STAGE_UNCHANGED`; a test asserts the service is only imported by the HTTP route
  - [ ] 6.4 Notes and timeline (candidate added, applications, stage changes, documents, profile reviews, notes)
  - [ ] 6.5 Isolation suite + hiring-manager scoping tests for every route
  - Verify: `pnpm test:integration --filter @ii/web`
  - _Requirements: 6.1–6.4, 9.1–9.4, 10.2–10.4, 11.1–11.3_

- [ ] 7. CV upload and text extraction
  - [ ] 7.1 Licence-check and add the PDF and DOCX extraction libraries (pinned)
  - [ ] 7.2 Upload route: magic bytes, size, checksum, `putObject`, document row + audit + `cv.extract` job in one transaction; cleanup on failure
  - [ ] 7.3 Signed-URL route for viewing the original (≤ 15 min, audited)
  - [ ] 7.4 Worker `cv.extract`: idempotent, normalised text stored, safe error codes, no content in logs
  - [ ] 7.5 Fixtures: synthetic PDF and DOCX CVs, a renamed text file, a PDF with no text; integration test route → storage → job → extracted text
  - Verify: `pnpm test:integration --filter @ii/web --filter @ii/worker`
  - _Requirements: 7.1–7.5, 8.1–8.3_

- [ ] 8. Roles screens
  - [ ] 8.1 `RolesGrid` and the Roles page on real data (props from the server component), real stats; delete unused demo exports
  - [ ] 8.2 Role detail page: Overview (`RoleForm`, `RequirementsEditor`, hiring managers) and Rubric (`RubricEditor`, versions, publish); "New role"
  - [ ] 8.3 Check at 1440 px and 390 px (UI screenshot hook)
  - Verify: `pnpm lint && pnpm typecheck`, screenshots reviewed against `ui.md`
  - _Requirements: 2.3–2.4, 4.5, 12.1–12.4_

- [ ] 9. Candidates screens
  - [ ] 9.1 Candidates list on real rows with URL-driven tabs, search, role filter, pagination; "Add candidate"
  - [ ] 9.2 Drawer: real overview, honest Ratings empty state, real Activity, "Move stage" + note
  - [ ] 9.3 Profile: real about/experience/skills with sources and the AI label, CV panel (upload, status, view original), applications with "Move stage", requirements "Not analysed yet", "Not scored", notes
  - [ ] 9.4 `StageStepper` and `StageChip` driven by workspace stages; closed outcomes as chips
  - [ ] 9.5 Links from dashboard/interviews/reports into candidates go to the list search
  - [ ] 9.6 Check at 1440 px and 390 px
  - Verify: `pnpm lint && pnpm typecheck`, screenshots reviewed against `ui.md`
  - _Requirements: 8.9, 10.5, 11.1, 12.1–12.6_

- [ ] 10. Seed data: synthetic Northwind roles, rubrics, candidates, applications, stage history and seeded profiles; idempotent
  - Verify: `pnpm db:seed` twice → same counts; screens show the seeded data
  - _Requirements: 13.1–13.3_

- [ ] 11. AI rubric drafting (needs spec 02 tasks 1–7)
  - [ ] 11.1 `rubric-drafter` agent + prompt + safety + sources; "Draft with AI" route and button; budget/provider errors shown clearly
  - [ ] 11.2 Fake-provider tests (normal, blocked competency, invalid sources, budget exceeded); eval fixtures
  - _Requirements: 5.1–5.6_

- [ ] 12. AI CV parsing and review (needs spec 02 tasks 1–7)
  - [ ] 12.1 `cv-parser` agent + prompt; worker `cv.parse` with checksum cache and grounding
  - [ ] 12.2 Profile review UI: edit/confirm facts, new reviewed version, "added by" labels
  - [ ] 12.3 Fake-provider tests incl. unmatched quotes dropped and the injection fixture; eval fixtures
  - _Requirements: 8.4–8.9_

- [ ] 13. End-to-end and exit gate
  - [ ] 13.1 Playwright: create role → requirements → rubric → add candidate with a CV → extracted CV visible → move stage → timeline shows it (desktop and phone)
  - [ ] 13.2 Exit gate: role + rubric + candidate with a parsed CV (sources visible) in a pipeline; full test suite; CI green
  - Verify: report commands, results and known gaps
  - _Requirements: 14.4–14.5, exit gate_
