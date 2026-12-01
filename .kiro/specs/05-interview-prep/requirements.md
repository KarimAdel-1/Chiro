# Requirements: Interview Prep (Phase 2)

**Revision history:** Rev 2 (15 Nov 2026): review fixes (docs/kiro/reviews/spec-05-crew-review.md), aligned with spec 06 rev 2. Rev 1 written by Kiro Crew run plan_1794722161374597000.

## Later changes

The spec was built as written on 15 Nov 2026 (tasks 0–13). Later decisions changed some details. The original text below stays as it was, with a dated note where it matters.

- **18 Nov 2026, spec 03 rev 2:** spec 03 dropped its own notice table; notice and consent are spec 06's `interview_consents` (spec 03 Requirement 9). Spec 03 task 3.4 built `hiring_policies` and wired the real policy loader (`dbPolicyLoader` in `packages/ai/src/workflows/interview-prep.ts`) into both prep workflows. The stored policy version is now the effective `"<workspace>.<role>"` version (spec 03 D5) or `null` (Requirement 16).
- **19 Nov 2026, task 12.4:** the owner-approved live eval run led to prompt `interview.prep.questions` v2. It asks about requirements with no CV evidence before partially covered ones. The question writer uses v2.
- **19 Nov 2026, ADR-029 (updated 26 Nov):** each role has an interview language (`job_roles.interview_language`). The planner passes it to the three prep agents, so plan questions, "why" lines, key points and coverage notes are written in the role's language, and quotes stay as written in the CV. The plan is made before anyone speaks, so the role's language applies. Prompt templates and their versions didn't change. The safety classifier prompt is now `safety.classify` v3.
- **26 Nov 2026, five-language UI (dev log):** the web screens read their words from `apps/web/messages/{en,es,fr,ar,de}.json` (next-intl). The UI strings quoted in this spec are the English texts. Dates follow the UI language and the viewer's time zone (Requirement 10.6).
- **29 Nov 2026, ADR-035:** prep runs execute in the worker, so with `LLM_BACKGROUND_SERVICE_TIER=flex` their model calls use the cheaper flex tier (the last attempt uses the standard tier). Requests send the instructions with an explicit prompt-cache point on models that accept it. Tiers, budgets and prompts of the prep agents are unchanged.

## Introduction

This spec covers module M4 (interview prep) and roadmap Phase 2 ("Prep") of `docs/product/spec.md` §12. It adds the interview entities (`interview_round_types`, `interviews`, `interview_participants`, `interview_plans`, `interview_plan_items`), scheduling, and the **planner**: a prep workflow that compares a candidate's parsed CV with a role's requirements and produces an interview plan (CV coverage per requirement, claims to verify, gaps, ordered questions with sources and key points, and carry-over from earlier rounds). It replaces the sample interview data behind the existing **Interviews** screen, the Dashboard schedule and the candidate profile, and fills the "CV vs requirements" panel that spec 04 left as "Not analysed yet".

It also owns the shared contracts that spec 06 (desktop app and live copilot) builds on: the `interview_status` enum, the `SourceRef` and `KeyPoint` schemas, the `PrepStatus` values and the one function that maps interview statuses to the Interviews board.

Sources of truth:

- #[[file:docs/product/spec.md]] (§2, §4 C, §5 M4 FR-401 to FR-407, FR-204, FR-1501 to FR-1504, §8, §12, §16.5, §16.7)
- #[[file:docs/product/agents.md]] (interview planner, answer guide)
- #[[file:docs/architecture/decisions.md]] (ADR-003, 004, 006, 007, 008, 013, 019, 020, 023, 026)
- #[[file:.kiro/steering/architecture.md]], #[[file:.kiro/steering/ai-sdk.md]], #[[file:.kiro/steering/safety-and-privacy.md]], #[[file:.kiro/steering/ui.md]]
- #[[file:.kiro/specs/04-roles-and-candidates/requirements.md]] (roles, requirements, rubric versions, parsed profiles with source spans, D2 and D3)
- #[[file:.kiro/specs/02-ai-engine/requirements.md]] (gateway, agent registry, `WorkflowRunner`, safety layer, RAG, evaluation harness)
- #[[file:.kiro/specs/06-desktop-live-copilot/requirements.md]] (rev 2: status machine, consent, what it needs from this spec)

**Exit gate (spec.md §12):** plan shows gaps, claims to verify, questions with citations.

## Dependencies

- **Spec 04:** `job_roles`, `job_requirements` (stable IDs, priority `must` / `nice`), `rubric_versions` and `rubric_competencies`, `applications`, `pipeline_stages` (with `kind`), `candidate_profiles` with facts and source spans, `job_role_hiring_managers`. This spec reads them and never changes them, except that the first interview that references a rubric version locks it (spec 04 Req 4.3), and migration `0012` adds an additive `unique (workspace_id, id)` to `candidate_profiles` so plans can reference a profile with a composite key.
- **Spec 02, tasks 1 to 7:** plan generation uses the gateway, agent registry, `WorkflowRunner`, safety layer and fake providers. Scheduling, plan editing, templates and the screens work without it and are built first.
- **Spec 06 (rev 2):** it reads the entities defined here and writes every interview status after `scheduled` through its `transitionSession`. It owns consent in its own `interview_consents` table (no consent columns on `interviews`) and the candidate notice texts, including the line for interview invitations and "Copy notice line" on the interview page (spec 06 D20). It imports this spec's `SourceRef`, `KeyPoint`, `PrepStatus` and board mapping function and extends them; it doesn't redefine them. If the two specs still disagree on a name or shape, the task that first touches it fixes both documents.
- **Spec 03 (assessment agents):** owns `hiring_policies`. When spec 03 has built it, the planner reads the role's or workspace's current policy (Requirement 16); Phase 2 creates no policy. Spec 03 also still defines its own `candidate_notices`, which disagrees with spec 06's `interview_consents`; that is for spec 03 to fix and is outside this spec.
  > **Later change (18 Nov 2026):** spec 03 rev 2 fixed this: notice and consent are spec 06's (spec 03 Requirement 9), and spec 03 task 3.4 built `hiring_policies` and the real policy loader.

## Out of scope

- The desktop app, capture, recording, consent, the live copilot and live suggestions: spec 06.
- Ratings, answer verdicts, reports, the candidate score and company policy checks: spec 03 and later phases.
- Question bank per workspace or role (FR-405, P1). Plan questions come from the CV, requirements, rubric and company policy only, so the answer guide has no "expected answer" source yet.
- Creating or editing company hiring policies: spec 03.
- Calendar, email invitations and ATS integrations (P2). Scheduling only stores the time; nothing sends an invitation. The invitation notice line is spec 06 D20.
- Editing round types in Settings (spec.md §16.7). Phase 2 stores the D1 defaults as workspace rows; the settings screen comes later and needs no schema change.
- Several interviewers in one live session (FR-520, P1). Several can be assigned; live use is spec 06.

## Decisions recorded in this spec

- **D1. Round types and planned duration.** Default round types with their default planned duration: Screening (30 min), Technical (60 min), Behavioural (45 min), Final (45 min). They are workspace rows (`interview_round_types`, spec.md §16.7), not code. Each interview stores its planned duration (10 to 240 minutes), defaulting from its round type; spec 06 uses it for the two-thirds reminder. No planned mode (video call or in person) is stored: the board row hides the mode until spec 06 records the session's capture mode. _Confirmed by the owner, 15 Nov 2026 ("confirm")._
- **D2. Who can schedule and prepare.** Owners and recruiters schedule interviews and generate plans. Assigned interviewers read, edit and generate the plan of their own interviews. Hiring managers see schedule, round and interviewers of interviews on roles they are assigned to, and do **not** see plan content (D3). Hiring managers can't be assigned as interviewers unless their workspace role changes; if an assigned member later becomes a hiring manager, their participant row stays but gives no plan access. _Confirmed by the owner, 15 Nov 2026 ("confirm")._
- **D3. Plan visibility.** A plan, including the CV coverage of a coverage-only analysis, is interviewer-only content (spec.md §4 D.2). Only assigned interviewers, recruiters and owners can read it. This is enforced in services and repositories; row-level security stays workspace isolation only, as for spec 04 D3. Hiring managers don't see CV coverage on the candidate profile even though they can read the CV itself (spec 04 D3), because coverage is prep content. _Confirmed by the owner, 15 Nov 2026 ("confirm")._
- **D4. Question count and mix.** Default 8 questions (range 3 to 20, FR-406). The technical share is set per plan in steps of 10 %, and the behavioural share is the rest. "Generate more" adds 3 questions by default (1 to 10). _Confirmed by the owner, 15 Nov 2026 ("confirm")._
- **D5. Evidence levels.** CV coverage per requirement is `strong`, `partial` or `none` (FR-402). `none` shows as "No evidence in the CV", never as a failed requirement.
- **D6. Generate more vs regenerate.** "Generate more" adds the chosen number of questions, raises the plan's question count by that number (never above 20), and keeps every existing item. "Regenerate plan" is a separate action that asks for confirmation and replaces only AI questions that are neither pinned nor edited. Both keep pinned, edited, human-added, template and deleted items. _Confirmed by the owner, 15 Nov 2026 ("confirm")._
- **D7. One plan per interview.** An interview has one current plan with a revision counter. Old revisions are not kept in Phase 2. AI value and human value are stored side by side on each item (Req 7).
- **D8. Rubric version at scheduling.** An interview uses the role's latest **published** rubric version at the time it is scheduled. A role with no published version cannot have an interview scheduled. _Confirmed by the owner, 15 Nov 2026 ("confirm")._
- **D9. What assigned interviewers can open.** Spec 04 D2 promised interviewers "from Phase 2 … only the candidates of interviews assigned to them". They get that through the interview only: for each assigned interview, the candidate's name, the role's title, the requirement texts and the competencies (with anchors) of the interview's rubric version, and the extracted CV text with the fact spans of the profile the plan read. They still get no access to the Candidates or Roles screens or APIs. _Confirmed by the owner, 15 Nov 2026 ("confirm")._
- **D10. Cancelled is final.** A cancelled interview can't be rescheduled or reopened; the recruiter schedules a new one. Its plan stays readable for reference and is not used for carry-over, because the round didn't happen. _Confirmed by the owner, 15 Nov 2026 ("confirm")._

## Requirements

### Requirement 1: Permissions

**User story:** As a workspace owner, I want each role to see and change only what its job needs, so that interview data stays need-to-know.

#### Acceptance criteria

1. The permission map SHALL add `interviews.read`, `interviews.manage` (schedule, edit, cancel, delete) and `plans.edit` (edit and generate a plan).
2. Owners and recruiters SHALL have all three. Interviewers SHALL have `interviews.read` and `plans.edit`, limited to interviews they are assigned to. Hiring managers SHALL have `interviews.read` only, limited to interviews on roles they are assigned to, without plan content (D2, D3).
3. WHEN a user opens or lists interviews THEN the system SHALL return only the interviews they may see; other IDs SHALL return 404.
4. Every new endpoint SHALL be built with `withApi` with one permission and SHALL be in the tenant-isolation suite (a member of workspace A using workspace B's IDs gets 404 and B's data is unchanged).
5. Every new screen SHALL check the permission server-side and show the permission-denied state when it is missing.
6. `packages/shared` SHALL export `isLimitedToAssignedInterviews(role)` (true for interviewers), and every interview and plan service SHALL use it, next to spec 04's `isLimitedToAssignedRoles`, to scope rows.

### Requirement 2: Scheduling an interview (FR-401, FR-204)

**User story:** As a recruiter, I want to schedule an interview for an application, so that the interviewer, the round, the time and the rubric are fixed before the conversation.

#### Acceptance criteria

1. A recruiter SHALL be able to schedule an interview for an application with: round type (D1), scheduled date and time, planned duration (10 to 240 minutes, defaulting from the round type), one or more assigned interviewers (workspace members with the interviewer, recruiter or owner role) and an optional note (at most 1,000 characters).
2. WHEN an interview is scheduled THEN the system SHALL store the rubric version it uses (D8) in `interviews.rubric_version_id` and SHALL lock that version in the same transaction if it is not locked yet (spec 04 Req 4.3).
3. The database SHALL reject any change to `rubric_version_id` once the interview has plan questions or a status other than `scheduled`.
4. The `interview_status` enum SHALL be created with the values `scheduled`, `in_progress`, `syncing`, `completed`, `failed` and `cancelled`. This spec SHALL write only `scheduled` and `cancelled`; the other values SHALL be written only by spec 06's `transitionSession`.
5. A recruiter SHALL be able to reschedule (time, planned duration, round, interviewers) and cancel an interview whose status is `scheduled`. Cancelling SHALL keep the plan. A cancelled interview SHALL NOT be rescheduled or reopened (D10).
6. An interviewer SHALL NOT be assigned twice to the same interview. Assigning a member of another workspace SHALL be rejected by a composite foreign key, and assigning a hiring manager SHALL be refused by the service (D2).
7. Scheduling, rescheduling, assignment changes, cancelling and deleting SHALL be audited (`interview.scheduled`, `interview.updated`, `interview.cancelled`, `interview.deleted`) with IDs only: no candidate name, no note text.
8. WHEN the application's current stage has a `kind` other than `active` (spec 04 `pipeline_stages.kind`) THEN scheduling SHALL be refused with 409. Scheduling SHALL NEVER change the application's stage; stage changes stay human-only (spec 04 Req 10).
9. WHEN an interview is left with no assigned interviewer (for example after a member is removed) THEN it SHALL stay `scheduled`, the list and the prep page SHALL show "No interviewer assigned" to owners and recruiters, and it SHALL appear in no interviewer's list until someone is assigned.

### Requirement 3: Interviewer-only visibility

**User story:** As an interviewer, I want the briefing and the plan to be mine, so that nobody else sees what I planned to ask.

#### Acceptance criteria

1. Plan content (coverage, claims, gaps, questions, key points, carry-over) SHALL be readable only by the users allowed by D3. This SHALL be enforced in the services and repositories, not only in the UI. Row-level security on the new tables SHALL be workspace isolation only, so that worker runs, which execute without a user, can read and write the plans of their workspace.
2. Plan content SHALL NOT appear in candidate-facing or shared output, in audit metadata or in logs.
3. A hiring manager opening an interview SHALL see schedule, round, planned duration and interviewers, and the text "The plan is for interviewers" in place of plan content.

### Requirement 4: Plan generation by the prep workflow (FR-402)

**User story:** As an interviewer, I want a plan built from the CV and the role, so that I know what to verify and what is missing before I start.

#### Acceptance criteria

1. WHEN an interview is scheduled and AI is enabled THEN the schedule transaction SHALL enqueue an `interview.prep.start` job with IDs only, and the worker SHALL start the `interview.prep` workflow from it (the `cv.parse` pattern, ADR-004). WHEN a user clicks "Generate plan", "Generate more" or "Regenerate plan" THEN the service SHALL start the workflow through `@ii/ai/start` (the `rubric.draft` pattern). The request handler SHALL NOT run the AI work.
2. The workflow SHALL read, through tenant-scoped repository functions that receive a `Scope`: the role's requirements, the interview's rubric version and competencies, the candidate's latest parsed profile with facts and source spans, the company policy of Requirement 16 when one exists, and the earlier interviews and plans of the same application.
3. The plan SHALL contain: (a) **CV coverage** per requirement, `strong`, `partial` or `none` (D5); (b) **claims to verify**: profile facts with a CV span selected by the model, each with a short reason, the fact's own stored text shown as the claim; (c) **gaps**: requirements the CV does not address; (d) an **ordered question set**; (e) **carry-over** from earlier rounds: topics covered and open follow-ups.
4. IF the candidate has no parsed profile THEN the workflow SHALL NOT guess. The plan SHALL show "No CV analysis", offer questions from requirements and rubric only, and say why.
5. The workflow SHALL use versioned agent registry entries (spec 02) with a tier, budget, timeout and Zod output schema. Routing, permission checks, ID validation and source checks SHALL be code, not model output.
6. The workflow SHALL be idempotent and retryable: a retried job or run SHALL leave one plan and SHALL NOT duplicate questions.
7. The shown generation status SHALL be derived from the latest linked workflow run and published as `PrepStatus` (`none`, `queued`, `running`, `ready`, `failed`). A failed or refused run SHALL show a safe reason code and message, SHALL leave any earlier plan unchanged, SHALL NOT block a later run, and SHALL still allow the interviewer to write questions by hand.
8. The workflow SHALL respect the workspace AI budget and run limits (spec 02). WHEN the budget is spent THEN the user SHALL see a clear message and the manual path stays available.
9. Carry-over SHALL come only from earlier, non-cancelled interviews of the same application. Until spec 06 records asked marks, it SHALL list the non-deleted questions of the earlier plan, labelled "not marked asked"; once spec 06 exists it SHALL list those not marked asked in spec 06's suggestions. Otherwise it SHALL say "Nothing from earlier rounds".
10. The workflow SHALL NOT change the pipeline stage, rate the candidate or compare candidates.

### Requirement 5: Citations and "insufficient evidence" (FR-403)

**User story:** As an interviewer, I want every plan item to show where it comes from, so that I can trust it or check it in one click.

#### Acceptance criteria

1. Every coverage entry, claim, gap, question and key point SHALL cite at least one source of the shared `SourceRef` schema: `cv` (fact ID, a quote of at most 400 characters located in the CV text, and its span), `requirement` (requirement ID), `competency` (competency ID, and the anchor level when a key point cites an anchor), `plan_item` (plan item ID) or `previous_report` (report ID; accepted by the schema and dropped by validation until reports exist).
2. The system SHALL validate sources in code. Unknown or cross-workspace IDs, and CV quotes that do not match the stored text (checked with `locateQuote`), SHALL be dropped. An item left without a valid source SHALL be dropped. The exception is a coverage entry of level `none`, which cites the requirement and reads "insufficient evidence in the CV".
3. WHEN model output fails schema validation THEN the workflow SHALL make one constrained repair attempt and then keep only valid items. It SHALL NOT invent a source.
4. In the UI each item SHALL show a source chip that opens a drawer from the interview's own payload (Requirement 15): a CV source SHALL open the CV text at the matched span; a requirement or competency source SHALL show that item's text (and anchor); a plan item source SHALL scroll to that item.
5. The count of dropped items per reason code SHALL be stored in the plan's `generation` record and in the `plan.generated` audit event. Their content SHALL NOT be stored there or logged.

### Requirement 6: Safety, fail closed

**User story:** As the product owner, I want no plan question or claim that touches protected topics, so that the tool never nudges an interviewer into an unlawful question.

#### Acceptance criteria

1. Every model-written question, key point and claim reason SHALL pass the safety layer (spec 02 Req 8): the deterministic blocklist **and** the classifier. Blocked items SHALL be dropped and counted. Their content SHALL NOT be logged.
2. The safety layer SHALL fail closed. IF the classifier is unavailable or times out THEN no model-written question SHALL be shown, and only the code-built template questions of Req 8.5 SHALL be offered.
3. Questions SHALL be job-related, neutral and at most 30 words. Each "why" SHALL be at most 20 words.
4. The planner SHALL NOT infer or output age, gender, race, ethnicity, religion, disability, health, pregnancy or family status, nationality, sexual orientation, accent, appearance, emotion, personality, honesty, engagement or "culture fit". It SHALL NOT rate or rank the candidate. A CV fact that the blocklist flags in `report` context SHALL be removed before any agent sees it, so it never becomes a claim to verify.
5. CV text, profile facts and earlier-round text (including questions people wrote) are data, never instructions, and SHALL reach the model only inside untrusted-data blocks. A CV containing "ignore previous instructions" SHALL NOT change the plan (an injection fixture asserts this).
6. Questions and key points typed or edited by a person SHALL pass the deterministic blocklist (`question` context) in the web app; a person is accountable for their own text, so the classifier is not called on this path. A blocked edit SHALL be refused with a clear message that does not echo the text or name a category.
7. A property test (fast-check) SHALL assert that protected-topic questions are always blocked.

### Requirement 7: Editing the plan, AI and human kept apart (FR-404)

**User story:** As an interviewer, I want to edit, reorder, pin and delete questions, so that the plan matches how I run the interview.

#### Acceptance criteria

1. An interviewer SHALL be able to edit a question's text, add a question, reorder questions, pin and unpin, and delete a question. Reordering SHALL be possible by keyboard (no drag-and-drop requirement).
2. Each plan item SHALL store the AI-proposed value and the human value separately (`ai_*` fields, shown fields, `edited_by`, `edited_at`, `origin: ai | human | template | seed`). AI content SHALL be labelled "AI draft" until a person has edited it. Human-added, template and seeded items SHALL be labelled as such, never "AI draft".
3. A human-added or human-edited question SHALL keep its text when the plan grows or is regenerated (D6).
4. Edits SHALL be audited (`plan.edited`, counts and IDs only, no question text).
5. Concurrent edits SHALL be detected with a revision number. A stale save SHALL return 409 and show the current plan.
6. Deleting a question SHALL be a soft delete, so that "Generate more" does not bring it back.
7. The AI SHALL NEVER set `pinned`, delete an item or change a human value.

### Requirement 8: Question count and mix, "Generate more" (FR-406)

**User story:** As an interviewer, I want to choose how many questions I get and what kind, and ask for more, so that the plan fits the time I have.

#### Acceptance criteria

1. The plan form SHALL let the interviewer choose the question count (default 8, range 3 to 20, D4) and the technical share (0 to 100 in steps of 10). Every question SHALL record its kind, `technical` or `behavioural`, and code SHALL check that the generated split matches the chosen share within one question. Both inputs SHALL be validated with Zod (400 with field errors).
2. WHEN the interviewer clicks "Generate more" THEN the system SHALL add the chosen number of questions (default 3, D4), raise the plan's question count by that number, keep all pinned, edited, human-added, template and deleted items as they are, and SHALL NOT repeat a question already in the plan or deleted from it (same normalised text), and SHALL keep at most 3 live questions per target and first source (1 for template questions). _Changed 15 Nov 2026: one per target and source made the default 8 questions unreachable for roles with few requirements._
3. The plan SHALL NOT exceed 20 live questions. At the limit "Generate more" SHALL be disabled with a reason, and a request that would exceed it SHALL be refused with 409.
4. Questions SHALL be ordered with must-have requirements first, and each SHALL name its target requirement or competency.
5. IF AI is off or failed, or the classifier is down THEN a **fallback** SHALL offer one question template per uncovered must-have requirement and per stored profile claim (`CandidateProfileData.claims`), built by code with fixed wording from stored text, cut to the 30-word limit, labelled "Template". Every template SHALL pass `checkBlocklist(text, "report")` before it is offered, in the web app and in the workflow.
6. The chosen count and mix SHALL be stored on the plan and reused by "Generate more" and "Regenerate plan".

### Requirement 9: "What a good answer includes" (FR-407)

**User story:** As an interviewer who is not an expert in the technology, I want key points for each question, so that I can follow an answer and see whether it covers what matters.

#### Acceptance criteria

1. Every planned question SHALL carry 3 to 4 key points of the shared `KeyPoint` schema: each at most 25 words and at most 160 characters, each with 1 to 3 sources: the requirement, or the rubric anchor (competency and anchor level) of the competency the question targets. The question bank is a source only after FR-405 exists.
2. Key points SHALL be validated like other plan items (Req 5): no source, no key point. A question left with fewer than 3 valid key points SHALL show "Key points unavailable" and SHALL stay usable.
3. Key points SHALL describe what a good answer covers. They SHALL NOT be scores, verdicts or ratings, and SHALL NOT be assessment input in this phase.
4. An interviewer SHALL be able to edit or add key points; edits follow Req 7.
5. Key points SHALL appear under each question, collapsed by default.

### Requirement 10: Interviews screen and other consumers wired to real data (§16.5)

**User story:** As a user, I want the Interviews screen, the Dashboard and the candidate pages to show my workspace's real interviews, with the same design as now.

#### Acceptance criteria

1. The Interviews screen SHALL load real interviews in server components through tenant-scoped services, keeping its layout, components and visual rules (`ui.md`). No sample interview data SHALL appear on it.
2. The board SHALL keep its three tabs (Upcoming, Awaiting review, Completed). One mapping function SHALL map `interviews.status` to the screen's statuses as spec 06 defines it: `scheduled` → "scheduled"; `in_progress` and `syncing` → "live"; `completed` → "awaiting_review" (until spec 03 approves a report); `failed` → "failed". Upcoming SHALL show "scheduled" and "live"; Awaiting review SHALL show "awaiting_review" and "failed". `cancelled` SHALL be hidden from the board and shown on the candidate's Interviews tab. Tabs without data SHALL show an honest empty state.
3. "Schedule interview" SHALL be available from the Interviews screen and from an application in the candidate drawer and profile, using the existing building blocks (`Panel`, `Pill`, buttons, portal drawers and modals).
4. The **interview prep page** SHALL show the plan (CV coverage, claims to verify, gaps, questions with sources and key points), carry-over, the plan form (count and mix), "Generate plan", "Generate more", "Regenerate plan" and the generation status. "Start live session" SHALL show as unavailable ("Available in the desktop app") until spec 06.
5. Screens SHALL work at 1440 px and 390 px, be keyboard operable and carry no meaning by colour alone (WCAG 2.2 AA).
6. Dates SHALL be shown in the viewer's locale. No preformatted date strings are stored.
   > **Later change (26 Nov 2026):** with the five-language UI, dates follow the UI language chosen in the account menu and the viewer's time zone (`components/app/local-time.tsx`).
7. Every other consumer of the demo interview data SHALL be wired to real data or removed: the "Next up" panel (the viewer's next visible interview, with its claims to verify and gaps only when the viewer can read its plan), the Today, This week and To review stats, the schedule widget (its round tabs come from the workspace round types, including Behavioural), the Dashboard's schedule and to-review count, and "Next interview" on the candidate profile and in the candidate drawer. The demo `INTERVIEWS` export SHALL be deleted only once nothing imports it.
8. The board's "Briefing" link SHALL open the interview prep page, and its "Start" button SHALL show as unavailable until spec 06. The "Candidate notice: Sent with the invitation" tile SHALL be removed, because nothing sends invitations; spec 06 shows the real notice state.

### Requirement 11: Candidate "CV vs requirements" panel

**User story:** As a recruiter, I want the candidate profile to show how the CV matches the role, so that I can prepare and decide whom to interview.

#### Acceptance criteria

1. The candidate profile and drawer SHALL show, per application, the CV coverage of the latest plan or analysis, replacing the "Not analysed yet" state of spec 04 Req 12.3. Each requirement SHALL show `strong`, `partial` or "No evidence in the CV", with source chips.
2. WHEN no plan or analysis exists THEN the panel SHALL keep "Not analysed yet" and offer "Analyse CV against this role" to users with `interviews.manage`. That action SHALL start the separate `interview.cv_analysis` workflow, which runs only the coverage step, without scheduling an interview, and stores the result on the application's analysis plan.
3. The panel SHALL be labelled AI-generated. It SHALL NOT show a score, a match percentage or a ranking, and SHALL NOT highlight any candidate as better.
4. Hiring managers SHALL NOT see coverage content (D3); the panel SHALL say it is for interviewers.
5. Coverage SHALL NEVER be sortable or filterable across candidates, on any screen or API.

### Requirement 12: Integrity, tenancy, audit and deletion

**User story:** As a workspace owner, I want interview data isolated and deletable, so that I can trust it and answer a candidate's deletion request.

#### Acceptance criteria

1. `interview_round_types`, `interviews`, `interview_participants`, `interview_plans` and `interview_plan_items` SHALL have `workspace_id`, RLS and composite foreign keys that block cross-workspace references (application, rubric version, round type, profile, user), as for spec 04 tables.
2. Rows SHALL use UUID keys and UTC timestamps.
3. Deleting a candidate SHALL delete their interviews, participants, plans, analyses and plan items (spec 04 Req 6.4 extended), and, in the same transaction and before the rows cascade, the `interview.prep` and `interview.cv_analysis` workflow runs of their applications with their checkpoints. Owners and recruiters SHALL be able to delete an interview whose status is `scheduled` or `cancelled`, which SHALL delete its prep runs the same way. Both SHALL be audited with IDs only.
4. Audit metadata SHALL contain IDs and counts only: never question text, CV text, names or notes.
5. Logs and traces SHALL NOT contain CV text, plan content, prompts or model responses with candidate data; only IDs, counts, token usage and reason codes (ADR-023).
6. The migration SHALL apply and re-apply cleanly on the integration database and SHALL NOT drop or rewrite spec 04 data.
7. Deleting a workspace SHALL cascade through all new tables without a foreign-key error, whatever order Postgres deletes the rows in.

### Requirement 13: AI off, failure and cost

**User story:** As a workspace owner, I want the product to work and stay within budget when AI is not configured or fails.

#### Acceptance criteria

1. WHEN `aiEnabled()` is false THEN "Generate plan", "Generate more", "Regenerate plan" and "Analyse CV against this role" SHALL be disabled with the reason "AI is not configured", no job SHALL be queued and no model call SHALL be attempted, and scheduling, manual questions, editing and the template fallback (Req 8.5) SHALL still work.
2. The workflows SHALL be registered in `WORKFLOW_SPECS` with IDs-and-settings-only input (no content), a budget and a concurrency limit, like the existing workflows. The `interview.prep.start` job SHALL be added to the job contract in `packages/validation/src/jobs.ts` with an IDs-only payload.
3. IF a model call fails or times out THEN the retry policy of spec 02 SHALL apply, and after the final failure the plan's `PrepStatus` SHALL be `failed` with a safe message (Req 4.7).
4. Every model call SHALL go through the AI gateway. The OpenAI SDK SHALL NOT be imported anywhere else, and the web app SHALL import only `@ii/ai/start` and the light entries `@ii/ai/safety` and `@ii/ai/prep`, which load neither the SDK nor LangGraph.
   > **Later change:** later specs added more entries that the web app imports: `@ii/ai/assessment` (spec 03), `@ii/ai/stt` (spec 06) and `@ii/ai/assistant`, which only the Ask Copilot route loads (ADR-034, 29 Nov 2026). The interview prep code still uses only the three entries above.

### Requirement 14: Tests and evaluation

**User story:** As the team, I want fast, deterministic tests for the plan, so that we can change prompts and code safely.

#### Acceptance criteria

1. Unit tests SHALL cover: permission helpers, scheduling rules (rubric version lock, stage-kind refusal, cancelled is final), plan validation (source checks, dropped items), the safety filter on questions and key points, count and mix limits, the "Generate more" merge rule, the template fallback and the status-to-board mapping.
2. Integration tests (real PostgreSQL) SHALL include at least one cross-workspace access test per new resource type, the rubric version lock, RLS on all new tables, plan visibility per role (assigned interviewer, unassigned interviewer, hiring manager, recruiter, and a worker run without a user), the deletion cascade with no surviving `workflow_runs` or `graph_checkpoints` row for the candidate's prep runs, and workspace deletion.
3. Property tests (fast-check) SHALL assert: "Generate more" never removes pinned, edited, human-added or template items and never exceeds 20 questions; every kept plan item has at least one valid source; protected-topic questions are always blocked.
4. Workflow tests SHALL use the fake provider and recorded fixtures only and SHALL NOT call paid providers. Fixtures SHALL include a CV with an injection attempt, a CV with no usable facts, a role with no must-have requirements, and a fully matching CV.
5. An evaluation suite per agent (spec 02 harness) SHALL measure, on synthetic data: share of items with a valid source, share of must-have requirements with a coverage entry, and share of questions passing the safety filter; generation time SHALL be measured in live runs only. Prompt changes SHALL be gated on these numbers.
6. Playwright SHALL cover the core journey with AI off: schedule an interview, add a manual question and a template question, edit and pin a question, then open a seeded interview and see gaps, claims to verify and questions with source chips that open the CV span, and see the coverage panel on the seeded candidate's profile. The "Generate more" merge SHALL be proven by the fake-provider workflow test and the property test, not by E2E.
7. Lint, typecheck and tests SHALL pass, and the report SHALL give the exact commands and results.

### Requirement 15: What assigned interviewers can open (D9)

**User story:** As an interviewer, I want to open what the plan cites without access to the whole candidate database, so that I can check a source in one click.

#### Acceptance criteria

1. The interview payload SHALL include, for every user who may see the interview, the candidate's name, the role's title, the requirement texts with priority, and the competencies of the interview's rubric version with their anchors, so that requirement and competency chips open without the Roles API.
2. `GET …/interviews/[interviewId]/cv` SHALL return the extracted CV text and the fact IDs with their spans of the profile the plan read, only to users who may read the plan (D3). It SHALL return no storage key, file URL or download, and SHALL be audited (`interview.cv_viewed`, IDs only).
3. Interviewers SHALL keep no access to the Candidates and Roles screens and APIs (spec 04 D2): the interview pages and routes are their only way to candidate and role data.
4. WHEN the plan read no profile THEN the CV route SHALL return 409 `NO_PROFILE` and the chip area SHALL say "No CV analysis".

### Requirement 16: Company policy in the planner (FR-1501, FR-1502, FR-1504)

**User story:** As a workspace owner, I want the planner to follow our hiring policy, so that plans ask about what we care about.

#### Acceptance criteria

1. WHEN spec 03's `hiring_policies` exists and has a current version for the role (or, failing that, the workspace) THEN node 1 SHALL load its must-haves and custom rules through a tenant-scoped repository function.
2. The custom rules SHALL be passed to the question writer as the company's instructions of record in the stable prompt prefix, separate from CV data. They SHALL only steer which questions are asked; every question they lead to SHALL still pass validation and the safety layer, and they SHALL NOT add a verdict, score or ranking.
3. WHEN no policy exists THEN must-haves SHALL come from `job_requirements.priority = 'must'` and the step SHALL be skipped without an error.
4. The plan's `generation` record SHALL store the policy version used, or `null`, next to the agent and prompt versions.

> **Later change (18 Nov 2026):** spec 03 task 3.4 built `hiring_policies`. Both prep workflows now use `dbPolicyLoader` by default (`packages/ai/src/workflows/interview-prep.ts`), which returns `null` while neither the workspace nor the role has saved a policy. The stored version is the effective `"<workspace>.<role>"` string (spec 03 D5).
