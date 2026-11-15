# Requirements: Interview Prep (Phase 2)

## Introduction

This spec covers module M4 (interview prep) and roadmap Phase 2 ("Prep") of `docs/product/spec.md` §12. It adds the interview entities (`interviews`, `interview_participants`, `interview_plans`), scheduling, and the **planner**: a prep workflow that compares a candidate's parsed CV with a role's requirements and produces an interview plan (CV coverage per requirement, claims to verify, gaps, ordered questions with sources, and carry-over from earlier rounds). It replaces the sample data behind the existing **Interviews** screen and fills the "CV vs requirements" panel that spec 04 left as "Not analysed yet".

Sources of truth:

- #[[file:docs/product/spec.md]] (§2, §4 C, §5 M4 FR-401 to FR-407, §8, §12, §16.5)
- #[[file:docs/product/agents.md]] (interview planner, answer guide)
- #[[file:docs/architecture/decisions.md]] (ADR-003, 004, 006, 007, 008, 013, 019, 020)
- #[[file:.kiro/steering/architecture.md]], #[[file:.kiro/steering/ai-sdk.md]], #[[file:.kiro/steering/safety-and-privacy.md]], #[[file:.kiro/steering/ui.md]]
- #[[file:.kiro/specs/04-roles-and-candidates/requirements.md]] (roles, requirements, rubric versions, parsed profiles with source spans)
- #[[file:.kiro/specs/02-ai-engine/requirements.md]] (gateway, agent registry, `WorkflowRunner`, safety layer, RAG, evaluation harness)

**Exit gate (spec.md §12):** plan shows gaps, claims to verify, questions with citations.

## Dependencies

- **Spec 04:** `job_roles`, `job_requirements` (stable IDs), `rubric_versions` and `rubric_competencies`, `applications`, `candidate_profiles` with facts and source spans. This spec reads them and never changes them, except that the first interview that references a rubric version locks it (spec 04 Req 4.3).
- **Spec 02, tasks 1 to 7:** plan generation uses the gateway, agent registry, `WorkflowRunner`, safety layer and fake providers. Scheduling, plan editing and the screens work without it and are built first.
- **Spec 06 (desktop app and live copilot), written in parallel.** It reads the entities defined here. It owns the live session, `consent_status`, `consent_confirmed_by/at` and every interview status after `scheduled`. If the two specs name or shape something differently, the difference is fixed in the task that first touches it.

## Out of scope

- The desktop app, capture, recording, the live copilot and live suggestions: spec 06.
- Ratings, answer verdicts, reports, the candidate score and company policy checks: spec 03 and later phases.
- Question bank per workspace or role (FR-405, P1). Plan questions come from the CV, requirements and rubric only, so the answer guide has no "expected answer" source yet.
- Company hiring policy (weights, knock-outs, custom rules): spec 03. The planner reads a policy when one exists; Phase 2 does not create one.
- Calendar, email invitations and ATS integrations (P2). Scheduling only stores the time.
- Several interviewers in one live session (FR-520, P1). Several can be assigned; live use is spec 06.

## Decisions recorded in this spec

- **D1. Round types.** Default set: Screening, Technical, Behavioural, Final. Stored as workspace configuration (spec.md §16.7), not code. _Pending product-owner confirmation._
- **D2. Who can schedule and prepare.** Owners and recruiters schedule interviews and generate plans. Assigned interviewers read and edit the plan of their own interviews. Hiring managers see schedule, round and interviewers of interviews on roles they are assigned to, and do **not** see plan content (D3). _Pending product-owner confirmation._
- **D3. Plan visibility.** A plan is interviewer-only content (spec.md §4 D.2). Only assigned interviewers, recruiters and owners can read it. _Pending product-owner confirmation._
- **D4. Default question count and mix.** Default 8 questions (range 3 to 20, FR-406). The technical and behavioural share is set per plan. _Pending product-owner confirmation._
- **D5. Evidence levels.** CV coverage per requirement is `strong`, `partial` or `none` (FR-402). `none` shows as "No evidence in the CV", never as a failed requirement.
- **D6. Generate more vs regenerate.** "Generate more" adds questions and keeps pinned, edited, human-added and deleted ones. "Regenerate plan" is a separate action that asks for confirmation and replaces only AI questions that are neither pinned nor edited. _Pending product-owner confirmation._
- **D7. One plan per interview.** An interview has one current plan with a revision counter. Old revisions are not kept in Phase 2. AI value and human value are stored side by side on each item (Req 7).
- **D8. Rubric version at scheduling.** An interview uses the role's latest **published** rubric version at the time it is scheduled. A role with no published version cannot have an interview scheduled. _Pending product-owner confirmation._

## Requirements

### Requirement 1: Permissions

**User story:** As a workspace owner, I want each role to see and change only what its job needs, so that interview data stays need-to-know.

#### Acceptance criteria

1. The permission map SHALL add `interviews.read`, `interviews.manage` (schedule, edit, cancel) and `plans.edit`.
2. Owners and recruiters SHALL have all three. Interviewers SHALL have `interviews.read` and `plans.edit`, limited to interviews they are assigned to. Hiring managers SHALL have `interviews.read` for interviews on roles they are assigned to, without plan content (D2, D3).
3. WHEN a user opens or lists interviews THEN the system SHALL return only the interviews they may see; other IDs SHALL return 404.
4. Every new endpoint SHALL be built with `withApi` and SHALL be in the tenant-isolation suite (a member of workspace A using workspace B's IDs gets 404 and B's data is unchanged).
5. Every new screen SHALL check the permission server-side and show the permission-denied state when it is missing.

### Requirement 2: Scheduling an interview (FR-401, FR-204)

**User story:** As a recruiter, I want to schedule an interview for an application, so that the interviewer, the round and the rubric are fixed before the conversation.

#### Acceptance criteria

1. A recruiter SHALL be able to schedule an interview for an application with: round type (D1), scheduled date and time, one or more assigned interviewers (workspace members with the interviewer, recruiter or owner role) and an optional note (at most 1,000 characters).
2. WHEN an interview is scheduled THEN the system SHALL store the rubric version it uses (D8) in `interviews.rubric_version_id` and SHALL lock that version in the same transaction if it is not locked yet (spec 04 Req 4.3).
3. The database SHALL reject any change to `rubric_version_id` once the interview has plan questions or a status other than `scheduled`.
4. This spec SHALL define only the statuses `scheduled` and `cancelled`. The later statuses (In progress, Syncing, Completed, Failed) belong to spec 06 and SHALL be added there without changing existing rows.
5. A recruiter SHALL be able to reschedule (time, round, interviewers) and cancel an interview that has not started. Cancelling SHALL keep the plan.
6. An interviewer SHALL NOT be assigned twice to the same interview. Assigning a member of another workspace SHALL be rejected by a composite foreign key.
7. Scheduling, rescheduling, assignment changes and cancelling SHALL be audited (`interview.scheduled`, `interview.updated`, `interview.cancelled`) with IDs only: no candidate name, no note text.
8. WHEN the application is in a closed stage (Hired, Not selected, Withdrawn) THEN scheduling SHALL be refused with 409. Scheduling SHALL NEVER change the application's stage; stage changes stay human-only (spec 04 Req 10).

### Requirement 3: Interviewer-only visibility

**User story:** As an interviewer, I want the briefing and the plan to be mine, so that nobody else sees what I planned to ask.

#### Acceptance criteria

1. Plan content (coverage, claims, gaps, questions, key points, carry-over) SHALL be readable only by the users allowed by D3, enforced in the repository and by RLS, not only in the UI.
2. Plan content SHALL NOT appear in candidate-facing or shared output, in audit metadata or in logs.
3. A hiring manager opening an interview SHALL see schedule, round and interviewers, and the text "The plan is for interviewers" in place of plan content.
4. The candidate notice text for invitations is spec 06 and spec 03 territory and is not part of the plan.

### Requirement 4: Plan generation by the prep workflow (FR-402)

**User story:** As an interviewer, I want a plan built from the CV and the role, so that I know what to verify and what is missing before I start.

#### Acceptance criteria

1. WHEN an interview is scheduled, or a user clicks "Generate plan", THEN the system SHALL enqueue the `interview.prep` workflow through the pg-boss worker, in the same transaction as the data it acts on (ADR-004). The request handler SHALL NOT run the AI work.
2. The workflow SHALL read, through tenant-scoped tools that receive a `Scope`: the role's requirements, the interview's rubric version and competencies, the candidate's latest parsed profile with facts and source spans, and the earlier interviews and plans of the same application.
3. The plan SHALL contain: (a) **CV coverage** per requirement, `strong`, `partial` or `none` (D5); (b) **claims to verify**: specific CV statements worth probing; (c) **gaps**: requirements the CV does not address; (d) an **ordered question set**; (e) **carry-over** from earlier rounds: topics covered and open follow-ups.
4. IF the candidate has no parsed profile THEN the workflow SHALL NOT guess. The plan SHALL show "No CV analysis", offer questions from requirements and rubric only, and say why.
5. The workflow SHALL use versioned agent registry entries (spec 02) with a tier, budget, timeout and Zod output schema. Routing, permission checks, ID validation and source checks SHALL be code, not model output.
6. The workflow SHALL be idempotent and retryable: running it twice for the same interview and inputs SHALL leave one plan, and a retry SHALL NOT duplicate questions.
7. The plan SHALL show its status (`queued`, `generating`, `ready`, `failed`). On failure it SHALL show a safe reason code and message, SHALL leave any earlier plan unchanged, and SHALL still allow the interviewer to write questions by hand.
8. The workflow SHALL respect the workspace AI budget and run limits (spec 02). WHEN the budget is spent THEN the user SHALL see a clear message and the manual path stays available.
9. Carry-over SHALL come only from earlier interviews of the same application. Until reports exist (later phases), it SHALL list the questions of the earlier plan that were not marked asked, labelled as such. Otherwise it SHALL say "Nothing from earlier rounds".
10. The workflow SHALL NOT change the pipeline stage, rate the candidate or compare candidates.

### Requirement 5: Citations and "insufficient evidence" (FR-403)

**User story:** As an interviewer, I want every plan item to show where it comes from, so that I can trust it or check it in one click.

#### Acceptance criteria

1. Every coverage entry, claim, gap, question and key point SHALL cite at least one source: `cv` (fact ID and a quote located in the CV text), `requirement` (requirement ID), `competency` (competency ID) or `previous_plan` (plan item ID), using the `SourceRef` shape of spec.md §9.
2. The system SHALL validate sources in code. Unknown or cross-workspace IDs, and CV quotes that do not match the stored text (checked with `locateQuote`), SHALL be dropped. An item left without a valid source SHALL be dropped. The exception is a coverage entry of level `none`, which cites the requirement and reads "insufficient evidence in the CV".
3. WHEN model output fails schema validation THEN the workflow SHALL make one constrained repair attempt and then keep only valid items. It SHALL NOT invent a source.
4. In the UI each item SHALL show a source chip. A CV source SHALL open the CV text at the matched span; a requirement or competency source SHALL open that item on the role.
5. The count of dropped items and their reason codes SHALL be stored on the run record. Their content SHALL NOT be logged.

### Requirement 6: Safety, fail closed

**User story:** As the product owner, I want no plan question or claim that touches protected topics, so that the tool never nudges an interviewer into an unlawful question.

#### Acceptance criteria

1. Every generated question, key point and claim SHALL pass the safety layer (spec 02 Req 8): the deterministic blocklist **and** the classifier. Blocked items SHALL be dropped and counted. Their content SHALL NOT be logged.
2. The safety layer SHALL fail closed. IF the classifier is unavailable or times out THEN no model-written question SHALL be shown, and only the code-built template questions of Req 8.5 SHALL be offered.
3. Questions SHALL be job-related, neutral and at most 30 words. Each "why" SHALL be at most 20 words.
4. The planner SHALL NOT infer or output age, gender, race, ethnicity, religion, disability, health, pregnancy or family status, nationality, sexual orientation, accent, appearance, emotion, personality, honesty, engagement or "culture fit". It SHALL NOT rate or rank the candidate. A CV fact about such a trait SHALL NOT become a claim to verify.
5. CV text and earlier-round text are data, never instructions. A CV containing "ignore previous instructions" SHALL NOT change the plan (an injection fixture asserts this).
6. Questions typed or edited by a person SHALL pass the same filter. A blocked edit SHALL be refused with a clear message.
7. A property test (fast-check) SHALL assert that protected-topic questions are always blocked.

### Requirement 7: Editing the plan, AI and human kept apart (FR-404)

**User story:** As an interviewer, I want to edit, reorder, pin and delete questions, so that the plan matches how I run the interview.

#### Acceptance criteria

1. An interviewer SHALL be able to edit a question's text, add a question, reorder questions, pin and unpin, and delete a question. Reordering SHALL be possible by keyboard (no drag-and-drop requirement).
2. Each plan item SHALL store the AI-proposed value and the human value separately (`ai_*` fields, edited fields, `edited_by`, `edited_at`, `origin: ai | human`). AI content SHALL be labelled "AI draft" until a person has reviewed or edited it. Human-added items SHALL be labelled as such.
3. A human-added or human-edited question SHALL keep its text when the plan grows or is regenerated (D6).
4. Edits SHALL be audited (`plan.edited`, counts and IDs only, no question text).
5. Concurrent edits SHALL be detected with a revision number. A stale save SHALL return 409 and show the current plan.
6. Deleting a question SHALL be a soft delete, so that "Generate more" does not bring it back.
7. The AI SHALL NEVER set `pinned`, delete an item or change a human value.

### Requirement 8: Question count and mix, "Generate more" (FR-406)

**User story:** As an interviewer, I want to choose how many questions I get and what kind, and ask for more, so that the plan fits the time I have.

#### Acceptance criteria

1. The plan form SHALL let the interviewer choose the question count (default 8, range 3 to 20, D4) and the mix (technical and behavioural share, in steps). Both SHALL be validated with Zod (400 with field errors).
2. WHEN the interviewer clicks "Generate more" THEN the system SHALL add questions up to the chosen count, SHALL keep all pinned, edited, human-added and deleted items as they are, and SHALL NOT repeat a question already in the plan or deleted from it (same normalised text, or same target and source).
3. The plan SHALL NOT exceed 20 questions. At the limit the button SHALL be disabled with a reason.
4. Questions SHALL be ordered with must-have requirements first, and each SHALL name its target requirement or competency.
5. IF AI is off or failed THEN a **fallback** SHALL offer one question template per uncovered must-have requirement and per claim to verify, built by code from stored text and labelled "Template".
6. The chosen count and mix SHALL be stored on the plan and reused by "Generate more".

### Requirement 9: "What a good answer includes" (FR-407)

**User story:** As an interviewer who is not an expert in the technology, I want key points for each question, so that I can follow an answer and see whether it covers what matters.

#### Acceptance criteria

1. Every planned question SHALL carry 3 to 4 key points, each at most 25 words, each with a source: the requirement, or the rubric anchor of the competency the question targets. The question bank is a source only after FR-405 exists.
2. Key points SHALL be validated like other plan items (Req 5): no source, no key point. A question left with fewer than 3 valid key points SHALL show "Key points unavailable" and SHALL stay usable.
3. Key points SHALL describe what a good answer covers. They SHALL NOT be scores, verdicts or ratings, and SHALL NOT be assessment input in this phase.
4. An interviewer SHALL be able to edit or add key points; edits follow Req 7.
5. Key points SHALL appear under each question, collapsed by default.

### Requirement 10: Interviews screen wired to real data (§16.5)

**User story:** As a user, I want the Interviews screen to show my workspace's real interviews, with the same design as now.

#### Acceptance criteria

1. The Interviews screen SHALL load real interviews in server components through tenant-scoped services, keeping its layout, components and visual rules (`ui.md`). No sample data SHALL appear on it.
2. The list SHALL group interviews as upcoming, in progress, awaiting report and completed, using only statuses that exist. Groups without data SHALL show an honest empty state.
3. "Schedule interview" SHALL be available from the Interviews screen and from an application in the candidate drawer and profile, using the existing building blocks (`Panel`, `Pill`, buttons, portal drawers and modals).
4. The **interview prep page** SHALL show the plan (CV coverage, claims to verify, gaps, questions with sources and key points), carry-over, the plan form (count and mix), "Generate plan", "Generate more" and the generation status. "Start live session" SHALL show as unavailable ("Available in the desktop app") until spec 06.
5. Screens SHALL work at 1440 px and 390 px, be keyboard operable and carry no meaning by colour alone (WCAG 2.2 AA).
6. Dates SHALL be shown in the viewer's locale. No preformatted date strings are stored.

### Requirement 11: Candidate "CV vs requirements" panel

**User story:** As a recruiter, I want the candidate profile to show how the CV matches the role, so that I can prepare and decide whom to interview.

#### Acceptance criteria

1. The candidate profile and drawer SHALL show, per application, the CV coverage of the latest plan or analysis, replacing the "Not analysed yet" state of spec 04 Req 12.3. Each requirement SHALL show `strong`, `partial` or "No evidence in the CV", with source chips.
2. WHEN no plan or analysis exists THEN the panel SHALL keep "Not analysed yet" and offer "Analyse CV against this role" to users with `interviews.manage`. That action SHALL run only the coverage step of `interview.prep`, without scheduling an interview, and store the result on the application.
3. The panel SHALL be labelled AI-generated. It SHALL NOT show a score, a match percentage or a ranking, and SHALL NOT highlight any candidate as better.
4. Hiring managers SHALL NOT see coverage content (D3); the panel SHALL say it is for interviewers.

### Requirement 12: Integrity, tenancy, audit and deletion

**User story:** As a workspace owner, I want interview data isolated and deletable, so that I can trust it and answer a candidate's deletion request.

#### Acceptance criteria

1. `interviews`, `interview_participants`, `interview_plans` and any plan item table SHALL have `workspace_id`, RLS and composite foreign keys that block cross-workspace references (application, rubric version, user), as for spec 04 tables.
2. Rows SHALL use UUID keys and UTC timestamps.
3. Deleting a candidate SHALL delete their interviews, participants, plans and analyses (spec 04 Req 6.4 extended) and SHALL be audited with IDs only. Owners and recruiters SHALL be able to delete an interview that has not started.
4. Audit metadata SHALL contain IDs and counts only: never question text, CV text, names or notes.
5. Logs and traces SHALL NOT contain CV text, plan content, prompts or model responses with candidate data; only IDs, counts, token usage and reason codes.
6. The migration SHALL apply and re-apply cleanly on the integration database and SHALL NOT drop or rewrite spec 04 data.

### Requirement 13: AI off, failure and cost

**User story:** As a workspace owner, I want the product to work and stay within budget when AI is not configured or fails.

#### Acceptance criteria

1. WHEN `aiConfigured()` is false THEN "Generate plan", "Generate more" and "Analyse CV against this role" SHALL be disabled with the reason "AI is not configured", no model call SHALL be attempted, and scheduling, manual questions, editing and the template fallback (Req 8.5) SHALL still work.
2. The workflow SHALL be registered in `WORKFLOW_SPECS` with IDs-only input, a budget and a concurrency limit, like the existing workflows.
3. IF a model call fails or times out THEN the retry policy of spec 02 SHALL apply, and after the final failure the plan status SHALL be `failed` with a safe message (Req 4.7).
4. Every model call SHALL go through the AI gateway. The OpenAI SDK SHALL NOT be imported anywhere else.

### Requirement 14: Tests and evaluation

**User story:** As the team, I want fast, deterministic tests for the plan, so that we can change prompts and code safely.

#### Acceptance criteria

1. Unit tests SHALL cover: permission helpers, scheduling rules (rubric version lock, closed-stage refusal), plan validation (source checks, dropped items), the safety filter on questions and key points, count and mix limits, the "Generate more" merge rule and the template fallback.
2. Integration tests (real PostgreSQL) SHALL include at least one cross-workspace access test per new resource type, the rubric version lock, RLS on all new tables and the deletion cascade.
3. Property tests (fast-check) SHALL assert: "Generate more" never removes pinned, edited or human-added items and never exceeds 20 questions; every kept plan item has at least one valid source; protected-topic questions are always blocked.
4. Workflow tests SHALL use the fake provider and recorded fixtures only and SHALL NOT call paid providers. Fixtures SHALL include a CV with an injection attempt, a CV with no usable facts, a role with no must-have requirements, and a fully matching CV.
5. An evaluation set (spec 02 harness) SHALL measure, on synthetic data: share of items with a valid source, share of must-have requirements with a coverage entry, share of questions passing the safety filter, and plan generation time. Prompt changes SHALL be gated on these numbers.
6. Playwright SHALL cover the core journey: schedule an interview, generate a plan (fake provider), edit and pin a question, "Generate more", and see the coverage panel on the candidate profile.
7. Lint, typecheck and tests SHALL pass, and the report SHALL give the exact commands and results.
