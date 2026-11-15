# Review of spec 05 as written by Kiro Crew

- **Subject:** `.kiro/specs/05-interview-prep/` as committed by Crew run `plan_1794722161374597000` (commit `33f3692` on branch `kirocrew/task/plan_1794722161374597000`; requirements 226 lines, design 302, tasks 107).
- **Reviewer:** an independent sub-agent in a clean context (15 Nov 2026), read-only. It checked the spec against `docs/product/spec.md`, `agents.md`, the ADRs, the steering files, the brief (`.kiro/crew/briefs/05-interview-prep.md`), spec 04's format, spec 06 rev 2 on `main`, and the code by search.
- **Line references:** `requirements.md`, `design.md` and `tasks.md` mean the files on the Crew branch. Every other path is on `main`.
- **Verdict:** request changes. The scope, traceability and safety rules are good. Five problems would break the build or leak data, and several names and shapes disagree with spec 06, which depends on this spec.

## What passed

- **Traceability** (checked with a script):
  - 84 acceptance criteria, and every one is cited by a task.
  - No task cites an ID that doesn't exist. The only token that isn't an ID is `exit gate` in task 12.
  - Every `Req n.m` cited in design.md exists.
  - Every task has `_Requirements:_`. Tasks 1–12 have a Verify line with commands, in spec 04's style (`pnpm test --filter …`, `pnpm test:integration --filter …`).
- **Structure:**
  - Tasks 0–12 with no gaps. Task 0 is the ⚠ decision task, and task 12.3 is the exit gate, placed last.
  - D1–D4, D6 and D8 are marked _Pending product-owner confirmation_. D5 and D7 restate the FR or a design choice, so leaving them unmarked is fine.
- **FR coverage:**
  - FR-401, 402, 404, 406 and 407 are covered.
  - FR-403 is covered except for `previous_report`; reports don't exist yet, so that is acceptable.
  - FR-405 is correctly out of scope.
  - FR-204: the rubric version is locked when the interview is scheduled, which matches spec 04 Req 4.3.
- **Names that are right:** all of these were checked against the code.
  - Tables: `job_requirements`, `rubric_competencies`, `rubric_versions.locked_at`, and `job_role_hiring_managers` (`schema.ts:203-225`).
  - The `workspace_memberships (workspace_id, user_id)` unique key (`schema.ts:73`), so the participant FK works.
  - The `KV001` → `RUBRIC_LOCKED` mapping (`0006_…sql:37-59`, `repositories/rubrics.ts:16-18`).
  - Migration `0012`; the last migration is `0011`.
  - In `packages/ai`: `WORKFLOW_SPECS`, `createAiRuntime` and `AgentRegistry([...], { prompts, tools })` (`workflows/runtime.ts:31-58`); `WorkflowError` with its UPPER_SNAKE regex (`runtime/nodes.ts:12-19`); `RlsCheckpointSaver` with `thread_id = run.id`.
  - Safety helpers: `locateQuote(source, quote)`, `checkGrounding`, `profileFactLookup`, `checkBlocklist(text, 'question')` and `normalise`.
  - The classifier is `safety.classifier` v2 with prompt `safety.classify` v2 (`safety/classifier.ts:38-41`). The prompt front matter `untrusted: cv_text=cv` is right.
  - API: `withApi` under `/api/v1/workspaces/[workspaceId]/`. The existing error codes it reuses exist (`errors.ts:6-25`).
  - Tooling: `evals/datasets/`, `pnpm eval --fixtures`, `pnpm db:seed`, the `ui-screenshot-check` hook, and the isolation suite (`apps/web/test/isolation.int.test.ts`).
- **Safety rules are right:**
  - Every plan item needs a source. Coverage at level `none` cites the requirement and reads "insufficient evidence".
  - Quotes are checked in code.
  - The safety layer uses the blocklist and the classifier, and fails closed to template questions.
  - There is a protected-topic property test and an injection fixture.
  - Word limits are enforced in code. The output schemas have no score, verdict or ranking fields.
  - Nothing changes a stage (Req 2.8, Req 4.10, test 4.4).
- **Consent:** spec 05 adds no `consent_*` columns, which is what spec 06 asks for.
- **Tests:** they use the fake provider and recorded fixtures, and the no-network guard stays on. Prompt changes are gated by the evals.
- **Encoding and truncation:**
  - All three files are valid UTF-8, with no BOM, LF line endings and a final newline. None of them is truncated.
  - `tasks.md` holds 17 × U+2192 `→` (bytes `E2 86 92`) and no mojibake. The "garbled arrows" the agent saw are the Windows console code page, not the file.
  - design.md is a separate problem (N1).

## Blockers

- **B1. Plan visibility in RLS doesn't do what it says** (`design.md:119-120`, Req 3.1 `requirements.md:79`, task 2.3 `tasks.md:20`).
  - Problem 1: the design adds "a second `select` policy" to `interview_plans` and `interview_plan_items`. The existing isolation policy is permissive and `FOR ALL` (`0006_roles_candidates_rls_and_locks.sql:19-34`), and permissive policies are ORed. A second permissive policy restricts nothing, so a hiring manager's query still returns plan rows. "Hiring managers match no policy" is wrong.
  - Problem 2: making the policy `AS RESTRICTIVE` with "a missing user setting returns no plan (fail closed)" breaks the worker.
    - Runs execute with `userId = run.createdBy` (`runtime/runner.ts:327-330`), and that is `null` for runs started by a worker job (`apps/worker/src/jobs/ai.ts:17`).
    - It is also null when the starter has since lost access. Then `load` and `persist` see no plan.
  - **Fix:** do what spec 04 D3 did for hiring managers. Keep RLS as workspace isolation only, and enforce plan visibility in the repositories and services. Add one integration test per role (assigned interviewer, unassigned interviewer, hiring manager, recruiter, worker run).
  - If RLS must enforce it, use `AS RESTRICTIVE FOR SELECT` with a `security definer` helper and an explicit, tested path for system runs. Then reword Req 3.1 to match whichever option is chosen.
- **B2. Interviewers can't open what the plan cites** (Req 1.2 `requirements.md:53`, Req 5.4 `:110`, design `:254`).
  - Interviewers hold only `workspace.read` (`packages/shared/src/permissions.ts:56-57`).
  - Spec 04 D2 (`04…/requirements.md:29`) promised that "from Phase 2 they see only the candidates of interviews assigned to them". Spec 05 grants no candidate access at all.
  - Yet a CV chip "opens the CV text at the matched span", which needs the candidate's document. A requirement or competency chip "opens that item on the role", which needs `roles.read`. The prep header also shows the candidate's name and role.
  - **Fix:**
    - Add interview-scoped reads for assigned interviewers: `GET …/interviews/[id]/cv` (the extracted text and spans of the profile the plan read, assigned interviewers only, audited) and the requirement and competency text in the interview payload.
    - Make chips open a drawer from that payload, not the Roles page.
    - Add a requirement (and a `permissions.ts` helper such as `isLimitedToAssignedInterviews`) that fulfils spec 04 D2.
- **B3. Planned duration is missing** (`design.md:27-40`).
  - Spec 06 needs "the planned duration of the interview" from spec 05 for the two-thirds reminder (spec 06 `requirements.md:31`, `:316`; `tasks.md:72`).
  - The Interviews board row shows `i.duration` and `i.mode` (`interview-board.tsx:115`, `:128-129`).
  - `interviews` has no duration column, and the schedule body has no duration (`design.md:134`).
  - **Fix:** add `planned_duration_min int not null` (check 10–240, default from the round-type config, D1) to the table, `ScheduleInterview`, `UpdateInterview` and the schedule dialog. Decide in D1 whether a planned mode (video call or in person) is stored for the row, or whether the row hides mode until spec 06 records the capture mode.
- **B4. The plan lifecycle doesn't fit the built workflow runner** (Req 4.1 `requirements.md:90`, Req 4.7 `:96`, Req 5.5 `:111`; `design.md:73`, `:82`, `:154`, `:186-190`, `:217`).
  - Problem 1: `WorkflowRunner.start()` opens its own transaction (`runtime/runner.ts:176-209`). The plan row, the run and the job can't be written "in one transaction through the runner's start path". Scheduling can't commit in the same transaction either.
  - Problem 2: there is no "final handler". A failed graph only sets `workflow_runs.status/error_code` (`runner.ts:389-397`). The dead-letter path does the same (`apps/worker/src/jobs/ai.ts:31-46`).
    - A separate `interview_plans.status` would stay `generating` forever and block every later run with `PLAN_BUSY`.
    - "The job claims it with `update … where status = 'queued'`" describes a job that doesn't exist. The generic `ai.workflow.run` job executes the run.
  - Problem 3: "dropped counts and reason codes live on the run" names a column that doesn't exist. `workflow_runs` has none for counts (`schema.ts:548-576`). `cv.parse` stores its counts on its output row (`parser`) and in the audit event (`cv-parse.ts:218-246`).
  - **Fix:** follow the two existing patterns.
    - In the schedule transaction, enqueue an `interview.prep.start` job `{ workspaceId, planId }` (the `cv.parse` pattern, `apps/worker/src/jobs/ai.ts:50-62`). For "Generate", start after commit like `rubric.draft` (`services/rubrics.ts:305-318`). Use the idempotency key `interview.prep:${planId}:${revision}`.
    - Drop the `plan_status` enum. Derive the shown status from the linked run (`queued`, `running`, `succeeded`, `failed`, plus `none`), as `toDraftView(run)` does.
    - Store the agent and prompt versions and the dropped counts in `interview_plans.generation jsonb`, and in the `plan.generated` audit event.
- **B5. The deletion cascade leaves candidate content in checkpoints** (Req 12.3 `requirements.md:198`, `design.md:82`, `:125`, task 2.4 `tasks.md:21`).
  - "`interview_plans.run_id` is set null; `workflow_runs` rows hold IDs only" misses that `graph_checkpoints` hold the full graph state: CV facts, coverage and question text.
  - The runner deletes checkpoints only on success or cancel. Failed runs keep them so they can resume (`runner.ts:85-90`, `:349-351`, `:389-397`).
  - The existing candidate delete handles exactly this for parse runs (`apps/web/src/server/services/candidates.ts:297-303`, `deleteWorkflowRunsForInput`, `repositories/ai-runs.ts:415-436`).
  - **Fix:** in candidate delete, interview delete and application-level analysis delete, call `deleteWorkflowRunsForInput(scope, "planId", planIds)` in the same transaction, before the rows cascade. Add an integration test that no `workflow_runs` or `graph_checkpoints` row for the candidate's plans survives.

## Spec 05 ↔ spec 06 alignment

Spec 06 rev 2 says spec 05 owns `interviews`, `interview_participants` and `interview_plans`, writes `scheduled`, provides plan item IDs and the planned duration, and adds no consent columns. Every mismatch found:

| #   | Topic                       | Spec 05                                                                                                                                                                                            | Spec 06                                                                                                                                                                            | Change                                                                                                                                                                                                                                                                       |
| --- | --------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| A1  | Status values               | Creates `interview_status` with `scheduled` and `cancelled` only. Spec 06 is to `alter type … add value` (Req 2.4 `requirements.md:67`, `design.md:37`, `:42`)                                     | Expects spec 05 to provide `scheduled`, `in_progress`, `syncing`, `completed`, `failed` (`requirements.md:30`); `transitionSession` writes all but `scheduled` (`design.md:48-62`) | **Spec 05:** create the enum with all six values in `0012`, write only `scheduled` and `cancelled`, and reword Req 2.4 to "values written only by spec 06's `transitionSession`". This avoids `ALTER TYPE` in a later migration and a second `pgEnum` definition.            |
| A2  | Planned duration            | Missing                                                                                                                                                                                            | Needed for the two-thirds reminder (`requirements.md:31`, `:316`; `tasks.md:72`)                                                                                                   | **Spec 05:** add `planned_duration_min` (B3). **Spec 06:** cite the column name in task 7.4.                                                                                                                                                                                 |
| A3  | Plan item source kind       | `previous_plan { itemId }` (`design.md:206`, Req 5.1)                                                                                                                                              | `plan_item { planItemId: z.string().max(64) }` "spec 05 format" (`design.md:275`); `suggested_questions.plan_item_id text?` (`design.md:154`)                                      | **Both:** one kind, `plan_item { planItemId: z.uuid() }`, for carry-over and planned suggestions. Spec 05 renames `previous_plan`. Spec 06 tightens it to `z.uuid()` and makes `plan_item_id` a uuid composite FK to `interview_plan_items`.                                 |
| A4  | Where `SourceRef` lives     | Its own union in `packages/validation/src/api/interviews.ts` (`design.md:89`, `:206`)                                                                                                              | Its own union in `packages/validation/src/live.ts`, plus an exported `ProfileFactId` (`design.md:261-277`)                                                                         | **Spec 05** builds first, so it owns the one `SourceRef`. Task 1.2 exports `ProfileFactId` from `ProfileFact` (today the regex is inline, `api/candidates.ts:94-98`) and includes `previous_report` for FR-403. **Spec 06** imports it and adds `transcript` and `kb_chunk`. |
| A5  | CV source shape             | Stores the located span with the source (`design.md:211`); no quote limit                                                                                                                          | `strictObject({ kind:'cv', factId, quote ≤ 400 })`, which rejects extra keys (`design.md:266`)                                                                                     | **Spec 05:** define `cv { factId, quote ≤ 400, charStart?, charEnd? }` in the shared schema. **Spec 06:** adopt it, or a stored plan source fails spec 06's validation.                                                                                                      |
| A6  | Key point                   | ≤ 25 words, sources not bounded (Req 9.1, `design.md:103`)                                                                                                                                         | `KeyPoint`: text ≤ 160 characters, 1–3 sources (`design.md:279-282`)                                                                                                               | **Spec 05:** define the shared `KeyPoint` (≤ 25 words **and** ≤ 160 characters, 1–3 sources). **Spec 06:** import it.                                                                                                                                                        |
| A7  | Board mapping               | "No new statuses"; groups "In progress, Awaiting report, Completed"; `cancelled` under a new "Cancelled" filter (`design.md:42`, `:250`; Req 10.2; task 8.1)                                       | `scheduled` and `live` in Upcoming; `completed` → `awaiting_review`; a new `failed` shown under Awaiting review (`design.md:63`, `requirements.md:450`)                            | **Spec 05:** adopt spec 06's mapping as the one mapping function and add `cancelled` → hidden from the board (shown on the candidate's Interviews tab). Remove "no new statuses" and the invented groups (S2). **Spec 06:** extend that function and don't redefine it.      |
| A8  | Participant kind            | "spec 06 adds a `kind` column with default `interviewer`" (`design.md:61`)                                                                                                                         | Adds no such column; participants come from server rows (`requirements.md:31`, `:439`)                                                                                             | **Spec 05:** remove the claim. State that every Phase 2 row is an interviewer, and that whoever first needs candidate or other participants adds `kind`.                                                                                                                     |
| A9  | Consent ownership           | Dependencies: spec 06 "owns … `consent_status`, `consent_confirmed_by/at`", which reads like columns (`requirements.md:22`). Req 3.4: invitation notice is "spec 06 and spec 03 territory" (`:82`) | `interview_consents` table, no columns on `interviews` (`requirements.md:32`); D20 owns the invitation line and "Copy notice line" (`:71`, `:132`)                                 | **Spec 05:** name `interview_consents` and spec 06 D20, and drop "spec 03". Out of this review's scope: spec 03 still has its own `candidate_notices` (`03…/design.md:40`), so spec 03 should change.                                                                        |
| A10 | Prep status in the app list | `plan_status` `queued/generating/ready/failed`, plus `none` in the API (`design.md:73`, `:154`)                                                                                                    | The desktop list shows "prep status" (`requirements.md:100`); the briefing says "No plan yet" (`tasks.md:163`)                                                                     | **Spec 05:** after B4, publish the derived values (`none`, `queued`, `running`, `ready`, `failed`) in `packages/validation`. Spec 06 reads them.                                                                                                                             |
| A11 | Asked marks for carry-over  | "Spec 06 stores asked marks in its own live tables" (`design.md:115`)                                                                                                                              | "Asked" marks the plan item for the session (`requirements.md:414`)                                                                                                                | They agree. **Spec 05:** name the query (spec 06 suggestions with a `plan_item` source and status `asked`) so carry-over switches to it without a redesign.                                                                                                                  |

These already agree, so no change is needed:

- The interview page route `interviews/[interviewId]` (spec 06 `design.md:679`, `tasks.md:233`).
- "Start live session" shown as unavailable until spec 06.
- Spec 06 deleting live runs on interview deletion (`requirements.md:428`).
- Hiring managers hidden from interviewer-only content.

## Should fix

- **S1. Apply the alignment table above.** Rows A1–A9 are spec 05 edits. Rows A3–A7 also need the small spec 06 edits listed in each row.
- **S2. The Interviews screen wiring doesn't match the built screen** (Req 10.2 `requirements.md:173`; `design.md:42`, `:250`; task 8.1 `tasks.md:69`).
  - The board has three tabs: Upcoming, Awaiting review, Completed (`interview-board.tsx:14-22`). It has no "In progress" or "Awaiting report" group to "stay". ui.md wins over spec.md §16.5's list, as spec 04 D1 already decided.
  - Several consumers of the demo data aren't wired:
    - the "Next up" panel, with its claims to verify and gaps (`interviews/page.tsx:81-127`);
    - the "Candidate notice: Sent with the invitation" tile (`:134`). With real data this is a false statement, because nothing sends invitations; show spec 06's notice state or remove it until spec 06 ships;
    - the stats (`:59-77`);
    - `ScheduleWidget kinds={["Screening","Technical","Final"]}` (`:37`), which must come from the D1 round types, including Behavioural;
    - the Dashboard (`app/[workspace]/page.tsx:18`, `:39`, `:42`), which also imports `INTERVIEWS`, so task 8.1 can't "delete the unused demo exports";
    - "Next interview: Not scheduled" on the candidate profile and drawer (`candidates/[candidateId]/page.tsx:182-183`, `candidates-table.tsx:676-682`), which spec 04 Req 12.3 left for Phase 2;
    - the "Briefing" and "Start" links (`interview-board.tsx:139`, `:146`).
  - **Fix:** list every consumer in the UI wiring table and in tasks 8 and 10. Point "Briefing" at the prep page.
- **S3. E2E can't show the exit gate with `AI_DISABLED=1`.**
  - CI and `pnpm dev:e2e` set `AI_DISABLED=1` (`.github/workflows/ci.yml:117`, `infra/dev/dev-e2e.mjs:10`), and no fake-provider mode exists for the running processes.
  - With AI off, Req 13.1 disables "Generate plan" and "Generate more". So task 12.1's "generate a plan on the fake provider … 'Generate more' keeps both" can't run.
  - "A seeded plan, as for spec 04" has no precedent: spec 04's E2E doesn't prove AI parsing (`tests/e2e/roles-candidates.spec.ts:11-13`).
  - **Fix:** E2E covers schedule → manual questions and templates → edit and pin → coverage panel. It then opens a **seeded** interview (task 11.1, seeded user) and asserts gaps, claims to verify and questions with source chips that open the CV span. Prove the "Generate more" merge in the fake-provider workflow test and the property test, not in E2E.
- **S4. Human-edit safety can't run in the web app as designed** (`design.md:153`, Req 6.6, task 5.1).
  - "The classifier when available" in a request handler needs `SafetyFilter`, the gateway and a run budget (`safety/classifier.ts:60-67`). That would pull the OpenAI SDK into `apps/web`, which `@ii/ai/start` exists to avoid (`packages/ai/src/start.ts:1-7`).
  - `checkBlocklist` and `normalise` aren't exported from `@ii/ai/start` either.
  - `normalised_text` and the merge function can't live in `packages/database` (`design.md:196`), because `@ii/ai` depends on `@ii/database`, not the other way round.
  - **Fix:**
    - Add a light export such as `@ii/ai/safety` with `blocklist.ts` and `locate.ts`, which import nothing.
    - Human text uses the blocklist only. A person is accountable for it, and the model-written path stays blocklist plus classifier.
    - Reword Req 6.6. Keep `mergePlanItems` in `packages/ai`.
- **S5. "Claims to verify" are re-written by the model when they already exist as facts.**
  - `CandidateProfileData.claims` already holds "CV statements worth verifying", with IDs and spans (`api/candidates.ts:131-132`).
  - The design has the coverage agent output new `claims: [{ text, sources }]` with an undefined `id` (`design.md:89`, `:231`).
  - Template questions then embed claim text, which is CV text, while the classifier is down (`design.md:221`), and the AI-off template path runs in the web app, where node 1's protected-fact filter doesn't run.
  - **Fix:**
    - A claim is `{ factId, reason ≤ 20 words }`, selected from profile facts. Its text is the stored fact.
    - With AI off, templates use `profile.claims` directly.
    - Every template passes `checkBlocklist(text, "report")` in both paths, which is the context `cv-parse.ts:108` uses for CV statements.
- **S6. The question mix and "Generate more" are under-specified** (FR-406; Req 8.1–8.2; `design.md:76`, `:198-201`, `:232`).
  - No item or model output records whether a question is technical or behavioural. The mix can't be produced, checked or shown.
  - "Generate more" only fills up to `question_count`, so at the default 8 it adds nothing.
  - **Fix:**
    - Add `kind enum(technical, behavioural)` to `interview_plan_items` and the writer schema, and check the split in code (±1).
    - Make "Generate more" add a chosen number (default 3), raise `question_count`, and stay ≤ 20.
- **S7. Company policy is missing from the planner** (FR-1501, FR-1502; agents.md planner input).
  - The planner's inputs include company policy, and custom rules are "applied by the planner".
  - Spec 05 only says "reads a policy when one exists" in Out of scope (`requirements.md:29`), with no requirement, no load step (`design.md:177`) and no version recorded.
  - Spec 06 already reads spec 03's `hiring_policies` if present (spec 06 `tasks.md:79`).
  - **Fix:**
    - Add a requirement: when a `hiring_policies` row exists for the workspace or role, node 1 loads its must-haves and custom rules, and they go to the question writer as instructions-of-record, not CV data.
    - Must-haves come from `job_requirements.priority` otherwise.
    - The plan stores `policy_version` (or `null`) next to the agent and prompt versions (B4).
- **S8. Integrity details that won't migrate as written** (`design.md:33-34`, `:77`, `:82`).
  - `candidate_profiles` has no `unique (workspace_id, id)` (`schema.ts:368-389`), so `profile_id` can't be a composite FK. Add the unique key in `0012`, which is additive.
  - Composite `ON DELETE SET NULL` would also null `workspace_id`. Use `ON DELETE SET NULL (run_id)` and `(profile_id)` (PG 15+), as spec 06 does for `copilot_run_id`.
  - `interviews → rubric_versions` `restrict` can make a workspace-deletion cascade fail, depending on the order rows are deleted. Use the default `NO ACTION`, and add a workspace-delete test.
- **S9. Make hiring-manager access consistent.**
  - The agent's flagged clash between Req 1.2 (`requirements.md:53`) and D2 (`:36`) isn't a clash in substance. Both give hiring managers `interviews.read` for interviews on assigned roles, without plan content.
  - spec.md §2 supports that. Hiring managers "view assigned roles' candidates", and the candidate's Interviews tab and timeline show rounds, status and interviewer (§16.4, FR-306). The briefing and plan are interviewer-only (§4 D.2).
  - Three edits remain:
    - say once, in D2, that hiring managers can't be assigned as interviewers unless their role changes (Req 2.1 already excludes them);
    - add Req 11.4, hiding CV coverage from hiring managers who can read the CV itself (spec 04 D3), to D3 as an explicit pending product choice;
    - the generate route's "`interviews.manage` or `plans.edit`" (`design.md:140`) can't be expressed. `withApi` takes one `permission` (`with-api.ts:88-90`). Use `plans.edit`, which owners and recruiters also hold.
- **S10. "Closed stage" uses stage names** (Req 2.8 `requirements.md:71`).
  - Stages are configurable. Their kinds are `active`, `hired` and `closed` (`packages/shared/src/pipeline.ts:6`).
  - **Fix:** refuse scheduling when `pipeline_stages.kind <> 'active'`.

## Nits

- **N1. Encoding damage in design.md.** The file is pure ASCII, and the `§` signs became `A`: "spec.md A8" (`design.md:61`) and "spec.md A9" (`:206`) should be §8 and §9. `requirements.md` keeps its 12 × `§` and `tasks.md` its arrows, so only design.md was folded. Restore `§` (and `→` / `≤` if wanted).
- Task 0 has no Verify line (`tasks.md:5-7`). Use, for example, "Verify: owner's answers recorded in requirements.md D1–D8".
- Req 3.4 (`requirements.md:82`) is not a requirement: it has no SHALL and can't be tested. Move it to Out of scope or Dependencies.
- The sources list (`requirements.md:11`) omits ADR-026, which the brief names for FR-407, and ADR-023, under which traces carry no content (relevant to Req 12.5).
- The agent table (`design.md:229-233`) lacks fields `AgentDefinition` requires (`registry/agents.ts:13-34`): `description`, `input` schema, `maxIterations` and the token caps in `budget`. State that `permissions: []` is deliberate, because system-started runs have role `null`.
- In services, use `aiEnabled()` (`apps/web/src/server/ai.ts:23-26`) rather than calling `aiConfigured()` directly (task 6.2).
- Protected-fact filtering at node 1 (`design.md:215`) should use `checkBlocklist(text, "report")`, like `cv-parse.ts:108`. The `question` rules are written for questions addressed to "you".
- Profile facts and earlier human-written questions passed to the agents (`design.md:180`, `:242`) are untrusted too. Wrap them with `wrapUntrusted`, not only the CV text.
- Evals are per agent (`evals/datasets/<agentId>/v1.jsonl`, `evals/baselines/<agentId>.fixtures.json`), so name the suites after the three agent IDs, not `interview.prep` (task 11.3). "Generation time" means nothing in `--fixtures` replay; measure it in `--live` only.
- Seeded plans (task 11.1) need an origin such as `seed` (spec 04 has `profile_origin 'seed'`) so they aren't labelled "AI draft".
- Key points that cite a rubric anchor need the level. Add `anchorLevel?` to the `competency` source, or say that the source is the competency.
- Behaviour is undefined in three places: un-cancelling or rescheduling a `cancelled` interview; an interview left with no interviewer after a member is removed (participants cascade, `design.md:58`); and whether the coverage panel can be sorted or filtered across candidates. Say "never sortable" (no ranking).
- Task 6.1 "and in the job contract": the generic `ai.workflow.run` job needs no change. Only the B4 `interview.prep.start` job goes in `packages/validation/src/jobs.ts`.
- Migration numbers: spec 05 takes `0012`. Spec 06 should take the next free number when it lands, not a fixed one.
- UI task 8 comes before workflow task 9. That is fine as a manual-first slice, but it differs from the brief's order. Say so in the tasks intro.

## Summary

The draft covers the scope, keeps every criterion traceable, avoids the wrong names that spec 06's draft had, and gets the safety rules right. It needs a revision that:

- moves plan visibility into the services (or a real restrictive policy);
- gives assigned interviewers access to what the plan cites;
- adds the planned duration;
- fits plan generation to `WorkflowRunner` as built (start, status, counts);
- deletes prep runs and their checkpoints with the candidate.

It should also take over the shared `SourceRef`, `KeyPoint`, status enum and board mapping that spec 06 depends on, using the names in the alignment table.
