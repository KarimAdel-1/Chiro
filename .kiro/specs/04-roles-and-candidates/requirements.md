# Requirements: Roles & Candidates (Phase 1)

## Introduction

This spec covers modules M2 (roles, requirements, versioned rubrics) and M3 (candidates, CVs, applications, pipeline) and roadmap Phase 1 of `docs/product/spec.md` §12. It replaces the sample data behind the existing **Roles** and **Candidates** screens with real, tenant-isolated data, and adds the actions those screens are missing (create/edit a role, add a candidate, upload a CV, move a stage).

Sources of truth:

- #[[file:docs/product/spec.md]] (§4 A–B, §5 M2/M3, §7, §8, §16.3–16.4)
- #[[file:docs/architecture/decisions.md]] (ADR-003, 006, 011, 014, 019)
- #[[file:.kiro/steering/ui.md]] (connect the existing screens; don't redesign them)
- #[[file:.kiro/specs/02-ai-engine/requirements.md]] (the gateway used for AI drafting and CV parsing)

**Exit gate (spec.md §12):** a role with requirements and a rubric, and a candidate with a parsed CV, sit in a pipeline. Every fact in the parsed profile links to its source in the CV.

**Dependency:** AI rubric drafting (Req 5) and AI CV structuring (Req 8.4–8.7) use `packages/ai` (spec 02, tasks 1–7). Everything else in this spec works without it and is built first.

## Later changes

The requirements below are kept as written. Decisions made after they were built changed some screens and fields; see `docs/architecture/decisions.md` and `docs/kiro/dev-log.md`.

- **15 Nov 2026, ADR-024:** CVs without usable text are read with an OCR fallback. Added as Requirement 15 (task 14).
- **19 Nov 2026, ADR-029:** each role has an interview language (`job_roles.interview_language`, migration `0017_interview_language.sql`), set in the role form; the AI writes in it.
- **26 Nov 2026 (dev log):** the web app's screens, Roles and Candidates included, are in five languages (`apps/web/messages/{en,es,fr,ar,de}.json`). Default stage names translate until a workspace renames them.
- **29 Nov 2026, D38:** the Candidates page has a List and a Board view (`?view=board`) with drag between stage columns. The role form asks for title, job description and interview language, with the other fields under "More details". A new role with a job description starts its AI rubric draft at once.
- **29 Nov 2026 (dev log):** a candidate's CV is analysed against the role's requirements as soon as they are tied to a job (`interview.cv_analysis`, spec 05), so "CV vs requirements" is no longer "Not analysed yet".

## Out of scope

- Interview scheduling and the interview plan, including "CV vs requirements" coverage: Phase 2. Until then the profile shows the requirements with a "not analysed yet" state, never a guessed match.
- Ratings and the candidate score: Phase 4 (spec 03). Phase 1 candidates show "Not scored".
- Company hiring policy and per-company weights: spec 03 (`hiring_policies`). Phase 1 stores a default weight per competency only.
- Agency client organisations, candidate search across workspaces, bulk CV import, duplicate detection, rubric templates (P1).
- Comparison grid and decisions: Phase 5.

## Decisions recorded in this spec

- **D1. Pipeline stages.** Stages are configurable per workspace (FR-305). The **default** set is the six stages the built screens already use (Applied, Screening, Interview, Assessment, Offer, Hired) plus two closed outcomes (Not selected, Withdrawn). This differs from the spec.md FR-305 example list (Sourced/Interviewing); the built UI wins per `ui.md`, and the names are configuration, not code. _Pending product-owner confirmation when written; confirmed 12 Nov 2026 (tasks.md, task 0)._
- **D2. Interviewers** get no direct access to roles or candidates in Phase 1. From Phase 2 they see only the candidates of interviews assigned to them (spec.md §2).
- **D3. Hiring managers** see only the roles they are assigned to, and those roles' candidates (spec.md §2).

## Requirements

### Requirement 1: Permissions

**User story:** As a workspace owner, I want each role to see and change only what its job needs, so that candidate data stays need-to-know.

#### Acceptance criteria

1. The permission map SHALL add `roles.read`, `roles.manage`, `candidates.read`, `candidates.manage` and `pipeline.move`.
2. Owners and recruiters SHALL have all five. Hiring managers SHALL have `roles.read`, `candidates.read` and `pipeline.move`. Interviewers SHALL have none of them (D2).
3. WHEN a hiring manager lists or opens roles, candidates or applications THEN the system SHALL return only those linked to roles the hiring manager is assigned to (D3); other IDs SHALL return 404.
4. Every new endpoint SHALL be built with `withApi` and SHALL be in the tenant-isolation suite (a member of workspace A using workspace B's IDs gets 404 and B's data is unchanged).
5. Every new screen SHALL check the permission server-side and show the permission-denied state when it's missing.

### Requirement 2: Job roles

**User story:** As a recruiter, I want to create and manage the roles I'm hiring for, so that candidates, rubrics and interviews hang off a clear role.

#### Acceptance criteria

1. A recruiter SHALL be able to create and edit a role with: title (required), team, seniority, employment type, work location type, salary range (free text), job description, status (`draft`, `open`, `paused`) and assigned hiring managers (workspace members with the hiring-manager role).

   > **Later change (19 and 29 Nov 2026):** roles also have an interview language (ADR-029). The form asks for title, job description and interview language first; the rest is under "More details", and the form's status default is `open` (D38).

2. WHEN a role is created or edited THEN the system SHALL record an audit event (`role.created`, `role.updated`), without the job description text in the metadata.
3. The Roles screen SHALL list the workspace's roles with the existing tabs (All, Active, Paused, Draft) and search by title, using real data.
4. Each role card SHALL show counts derived from real applications: applicants (all applications), interviewing (applications in an active stage after the first), hired (applications in the hired stage). No hard-coded counters.
5. Role titles and text fields SHALL be validated with Zod (lengths, trimmed); invalid input SHALL return 400 with field errors.

### Requirement 3: Requirements

**User story:** As a recruiter, I want each role's requirements marked must-have or nice-to-have, so that interview prep and policy checks know what matters.

#### Acceptance criteria

1. A role SHALL have an ordered list of requirements, each with text and priority `must` or `nice`.
2. A recruiter SHALL be able to add, edit, reorder and remove requirements; changes SHALL be audited (`role.requirements_updated`).
3. Requirements SHALL have stable IDs, so later phases can cite them (`{ kind: "requirement", requirementId }`).

### Requirement 4: Rubrics and versions

**User story:** As a recruiter, I want a versioned competency rubric per role, so that every interview is assessed against a fixed, known standard.

#### Acceptance criteria

1. Each role SHALL have one rubric with numbered versions. A version SHALL contain competencies, each with name, description, observable indicators, a behavioural anchor per level (Below, Partially meets, Meets, Exceeds) and a default weight (positive integer, default 1).
2. The latest version SHALL be editable while it is a draft.
3. WHEN a version is locked (Phase 2 locks it when the first interview references it) THEN the database SHALL reject any change to it or its competencies, and an edit SHALL create a new draft version copied from it.
4. Each version SHALL record who created it and when; publishing and locking SHALL be audited.
5. The Roles screen card SHALL show the competency count of the role's latest version.

### Requirement 5: AI-drafted rubric

**User story:** As a recruiter, I want the AI to draft a rubric from the job description, so that I start from something good and edit it instead of writing from scratch.

#### Acceptance criteria

1. WHEN the recruiter clicks "Draft with AI" on a role with a job description THEN the system SHALL call the rubric-drafting agent through the AI gateway (spec 02) and store the result as a new **draft** version labelled AI-generated.
2. The draft SHALL contain only job-related competencies; the safety layer (spec 02 Req 8) SHALL block competencies about protected traits, personality, "culture fit" or audio characteristics.
3. Each drafted competency SHALL cite the requirement IDs or job-description spans it comes from.
4. The AI SHALL never publish or lock a version; a person reviews and edits the draft.
5. The call SHALL respect the workspace's AI budget; IF the budget is exceeded or the provider fails THEN the recruiter SHALL see a clear message and can still write the rubric by hand.
6. Tests SHALL use the fake provider only.

> **Later change (29 Nov 2026):** a role created with a job description starts the same AI draft straight away, without the click (D38). The result is still an unpublished draft (5.4).

### Requirement 6: Candidates

**User story:** As a recruiter, I want a candidate record with only what the workflow needs, so that we can run the process without collecting irrelevant personal data.

#### Acceptance criteria

1. A candidate SHALL have: full name (required), email, phone, location, links (up to 5 URLs), source, availability. There SHALL be **no** demographic fields (age, gender, nationality, photo, …).
2. A recruiter SHALL be able to add a candidate, optionally applying them to a role in the same step, and edit them; both SHALL be audited without personal data in the metadata (IDs only).
3. Emails SHALL be stored lower-case; links SHALL be validated as http(s) URLs.
4. Deleting a candidate SHALL delete their documents (database rows and stored files), profiles, applications, stage changes and notes, and SHALL be audited (`candidate.deleted`, IDs only). Only owners and recruiters can delete.

### Requirement 7: CV upload

**User story:** As a recruiter, I want to upload a candidate's CV, so that it can be parsed and used to prepare interviews.

#### Acceptance criteria

1. A recruiter SHALL be able to upload a CV as PDF or DOCX up to 10 MB.
2. The server SHALL check the declared type, the file's magic bytes and the size, and SHALL refuse anything else (415/413) without storing it.
3. The file SHALL be stored in private storage under the workspace prefix (`workspaces/<id>/candidates/<id>/documents/<id>`) with its SHA-256 checksum; storage keys SHALL never be returned to the browser.
4. The original CV SHALL be viewable by authorised users through a short-lived signed URL (≤ 15 min), and each view SHALL be audited (`document.viewed`).
5. Uploading SHALL be audited (`document.uploaded`, IDs, type and size only) and SHALL enqueue text extraction in the same transaction as the document row.

### Requirement 8: CV extraction and parsing

**User story:** As a recruiter, I want the CV turned into a structured profile where every fact links back to the CV, so that I can trust it and correct it.

#### Acceptance criteria

1. A worker job SHALL extract the plain text from the PDF or DOCX and store it with the document; extraction failures SHALL mark the document `extraction_failed` with a safe error code and never crash the worker.
2. Extraction SHALL be idempotent (re-running a job for the same document does nothing new).
3. The extracted text SHALL never appear in logs, traces or audit metadata.
4. WHEN extraction succeeds THEN a parse job SHALL structure the text into a profile through the AI gateway (spec 02): headline, summary, skills, work experience (company, title, start, end, bullet points), education, and claims worth verifying.
5. Every fact in the profile SHALL carry a source span (`charStart`, `charEnd`) into the extracted text and the quoted text; the system SHALL reject facts whose quote doesn't match the text at that span (spec 02 grounding validators).
6. The CV text SHALL be passed to the model only inside an untrusted-data block; instructions inside a CV SHALL have no effect (tested with an injection fixture).
7. Parsing SHALL be cached by file checksum within the workspace (the same file isn't parsed twice).
8. A recruiter SHALL be able to review and correct the profile; corrections SHALL be stored as a new profile version with `reviewed_by`/`reviewed_at`, keeping the parsed version; corrected facts without a source SHALL be labelled "added by <name>".
9. The candidate profile screen SHALL show the profile's facts with their source and the AI-generated label until reviewed.

### Requirement 9: Applications

**User story:** As a recruiter, I want to apply a candidate to one or more roles, so that each role has its own pipeline.

#### Acceptance criteria

1. An application SHALL link one candidate to one role; a candidate SHALL be able to apply to several roles, but only once per role (409 on duplicates).
2. A new application SHALL start in the workspace's first active stage.
3. The candidate and role SHALL belong to the same workspace (composite foreign keys).
4. The Candidates list SHALL show one row per application (candidate × role), plus candidates with no application under "All" with role "—".

### Requirement 10: Pipeline stages

**User story:** As a recruiter, I want to move candidates through my workspace's stages by hand, with a record of who moved them and why, so that the pipeline reflects human decisions only.

#### Acceptance criteria

1. Each workspace SHALL have an ordered list of stages, each with a key, label and kind (`active`, `hired`, `closed`). New workspaces SHALL get the default set (D1); existing workspaces SHALL be backfilled by migration.
2. WHEN a person with `pipeline.move` moves an application to another stage THEN the system SHALL update the application, insert a stage-change row (from, to, by, at, optional note ≤ 500 characters) and an audit event, in one transaction.
3. Stage changes SHALL be human-only: there SHALL be no code path where an AI agent, job or workflow changes a stage (a test asserts the stage-change service is only reachable from the HTTP handler).
4. Moving to the stage the application is already in SHALL be rejected (409).
5. The Candidates screen SHALL offer "Move stage" from the drawer and the profile, operable by keyboard (no drag-and-drop requirement).

   > **Later change (29 Nov 2026):** the Candidates page also has a Board view where cards are dragged between stage columns (`@dnd-kit/core`; mouse, touch and keyboard). A drag calls the same stage-move API as "Move stage" and is undone if refused (D38).

6. Owners SHALL be able to rename and reorder stages and add stages, but not delete a stage that applications are in; this SHALL be audited.

### Requirement 11: Candidate timeline

**User story:** As a recruiter, I want a candidate timeline, so that I can see what happened and when.

#### Acceptance criteria

1. The candidate drawer's Activity tab and the profile SHALL show real events: candidate added, applications created, stage changes (with note and who), CV uploads and profile reviews, and notes, newest first.
2. Recruiters and hiring managers with access SHALL be able to add a note (≤ 2,000 characters) to an application; notes SHALL be audited (IDs only).
3. Timeline entries SHALL show dates in the viewer's locale; no preformatted date strings are stored.

### Requirement 12: Screens wired to real data

**User story:** As a user, I want the Roles and Candidates screens to show my workspace's real data, with the same design as now.

#### Acceptance criteria

1. The Roles screen, Candidates list, candidate drawer and candidate profile SHALL load real data in server components through tenant-scoped services, keeping their current layout, components and visual rules (`ui.md`).
2. Search, tabs and the role filter SHALL work through query parameters and server queries.
3. Fields without real data yet SHALL show honest empty states: "Not scored" (Phase 4), "Not scheduled" (Phase 2), "Not analysed yet" for CV-vs-requirements (Phase 2). No sample data SHALL appear on these screens.

   > **Later change:** spec 05 filled "CV vs requirements" with a real analysis, and since 29 Nov 2026 it starts as soon as the candidate is tied to a job (dev log 2026-11-29).

4. New actions (create/edit role, edit requirements and rubric, add candidate, upload CV, move stage, add note) SHALL use the existing building blocks (`Panel`, `Pill`, buttons, portal drawers/modals) and work at 1440 px and 390 px.
5. Demo exports that nothing imports any more SHALL be deleted. Screens still on sample data (dashboard, interviews, reports) SHALL keep working, and their links into candidates SHALL lead to the Candidates list search instead of a profile that doesn't exist.
6. The dashboard SHALL keep its current content until its own phase; this spec doesn't change it except for broken links.

### Requirement 13: Seed data

**User story:** As the team preparing the demo, I want realistic synthetic roles and candidates in the demo workspace, so that the screens look alive without real personal data.

#### Acceptance criteria

1. `pnpm db:seed` SHALL create the demo roles, requirements, rubrics, candidates, applications, stage history and CV-derived profiles in the Northwind workspace from synthetic data (names and companies are fictional), idempotently.
2. Seeded profiles SHALL be marked as seeded, not as AI-parsed.
3. The seed SHALL refuse to run in production (existing rule).

### Requirement 14: Isolation, integrity and quality

**User story:** As the platform, I want every new table and endpoint isolated per workspace and tested, so that no customer can see another's candidates.

#### Acceptance criteria

1. Every new table SHALL be tenant-owned with RLS (policy on `workspace_id`), minimal grants for `app_user`, and composite foreign keys so a child can't reference a parent in another workspace.
2. RLS integration tests SHALL cover every new table (no rows without context, only own rows, mismatched inserts fail).
3. A property-based test (fast-check) SHALL show that for random workspaces and records, listing roles, candidates and applications in one workspace never returns another workspace's rows.
4. A Playwright test SHALL cover: create a role → add requirements → edit the rubric → add a candidate with a CV → see the extracted CV → move the application to the next stage → see the change on the timeline.
5. Lint, typecheck, unit, integration, licence and E2E checks SHALL pass in CI.

### Requirement 15: Reliable CV reading with an OCR fallback (added 15 Nov 2026)

**User story:** As a recruiter, I want every CV to be read, including scans, photos and unusual layouts, so that I never have to retype a profile because the file was hard to read.

Source: spec.md FR-309, ADR-024.

#### Acceptance criteria

1. WHEN text extraction finishes THE worker SHALL run a quality check in code (characters per page, share of letters and digits, recognisable words) and record its result on the document.
2. IF a PDF has no text layer, or its text fails the quality check, THEN THE worker SHALL run the OCR fallback: render each page to an image, send it through the AI gateway's `vision` tier, and store the returned text as the document's text, marked `text_source = ocr`.
3. THE OCR prompt SHALL treat the page as data, never instructions; its output SHALL be validated; facts parsed from OCR text SHALL keep source spans into that text, and the CV panel SHALL say the text came from OCR.
4. THE OCR fallback SHALL be capped per document (pages and spend) and by the workspace's AI budget, SHALL write the `llm_usage` ledger, and SHALL run only when AI is configured (`aiConfigured()`); without AI the document fails as today with `no_text`.
5. IF OCR also fails or is over budget THEN THE document SHALL show "Couldn't read the file" with a safe, specific reason.
6. A synthetic CV test set SHALL cover a single-column text PDF, a two-column layout, a design-tool export, a PDF with garbled text, a scanned PDF, a photographed CV and a DOCX; tests SHALL run on recorded fixtures (no paid calls), and an eval suite SHALL measure how many expected facts are found per format.
