# Implementation Plan: Assessment Agents, Candidate Score and Company Policy

Revision 2 (18 Nov 2026). Each task ends with its verification step; report exact commands and results. Tests never call a paid provider: workflow tests and E2E use the fake provider (`AI_FAKE=1`). Paid model calls (live evals, the exit gate on OpenAI) only with explicit approval (**⚠ paid call: ask first**).

- [x] 1. Score module and shared contracts
  - [x] 1.1 `packages/shared/src/scoring.ts`: `computeScore`, `knockOutFlags`, `LEVEL_POINTS`, `SCORE_FORMULA_VERSION` per design.md
  - [x] 1.2 Unit tests: equal and custom weights, `not_assessed` and unconfirmed excluded, threshold boundary (exactly 60 %), rounding half up, empty input, single rating; fast-check properties from design.md; knock-out flags only from confirmed `not_met`
  - [x] 1.3 `packages/shared`: permissions `policies.edit`, `assessments.review`, `assessments.read` with the role map (D6, D7); error codes `ASSESSMENT_REVIEWED`, `RATINGS_NOT_OPENED`, `RATINGS_UNCONFIRMED`, `REPORT_STALE`, `REPORT_APPROVED`, `ASSESSMENT_RUNNING`
  - [x] 1.4 `packages/validation/src/api/assessments.ts`: enums, policy schemas (limits from design.md), review request schemas, view schemas; a test that no assessment schema has a score, rank, recommendation, verdict-on-candidate or hire field other than the rubric `level`
  - Status (18 Nov 2026): done. `packages/shared/src/scoring.ts`: `computeScore` (integer weights, `not_assessed` and unconfirmed excluded but counted in coverage, threshold compared exactly, round half up, `null` = "Insufficient evidence"), `knockOutFlags` (confirmed `not_met` only), `LEVEL_POINTS`, `RATING_LEVELS`, `RATING_LABELS`, `POLICY_RESULTS`, `DEFAULT_COVERAGE_THRESHOLD`, formula version "1"; 15 tests including five fast-check properties. Permissions `policies.edit` (owner), `assessments.review` (owner, recruiter, interviewer), `assessments.read` (all four; services limit hiring managers and interviewers), `canEditPolicy(role, recruitersCanEdit)`; the reviewed matrix snapshot updated. Six error codes with safe messages. `packages/validation/src/api/assessments.ts`: enums, policy inputs (threshold in 5 % steps, limits, unique IDs, CEFR), evidence, report sections, critic issues, review requests; tests include a recursive check that no schema key mentions score, rank, recommend, hire, prefer, winner, best, shortlist or reject. Results: shared 44 pass, validation 68 pass, typecheck and lint clean.
  - Verify: `pnpm --filter @ii/shared test && pnpm --filter @ii/validation test`
  - _Requirements: 6.1, 6.2, 6.5, 6.7, 10.3, 14.2_

- [x] 2. Database: schema, migration, RLS, repositories
  - [x] 2.1 Drizzle schema for the nine tables and five enums in design.md; composite FKs on workspace; cascades (session → assessment → children; application → assessment)
  - [x] 2.2 Migration `0015_assessments.sql`: tables, the `0006` RLS loop, grants, immutability triggers (`hiring_policies` rows; approved `assessment_reports`, SQLSTATE `KV004`), the practice check
  - [x] 2.3 Repositories (Scope only): policies (current workspace/role policy, effective policy, new version, history), question-bank answers, assessments (create with children in one transaction, get current for a session, supersede, status, opened), answer/ratings/policy-check updates, scores (upsert draft/confirmed, confirmed per application per D9), reports (current, edit with revision, approve, new version), comparison summaries
  - [x] 2.4 Integration tests: RLS on every table; cross-workspace FK rejection; immutability triggers; policy versions; superseding; cascade on candidate delete and practice purge; fast-check: random workspaces see only their own assessments
  - Status (18 Nov 2026): done. Nine tables and six enums in `schema.ts`; migration `0015_assessments.sql` (drizzle-kit output plus the hand-written part: six `ON DELETE SET NULL (column)` FKs, minimal grants with column-level updates for people's decisions only, the RLS loop, `hiring_policies_immutable` (KV008, any role) and `assessment_reports_approved_guard` (KV009)). The assessment row is written when the run stores its results, so its status is `needs_review`, `approved` or `superseded`; a partial unique index keeps one current assessment per session. Repositories: `policies.ts` (current, by ID, history, versioned insert with conflict on a stale base or a race, pure `combinePolicies` and `getEffectivePolicy`, question-bank answers) and `assessments.ts` (store in one go with superseding, detail, states per session, opened ratings, verdict override, confirm, accept all, policy-check result, draft/confirmed score upsert, confirmed score per application per D9, report edit with revision and new version after approval, approve, comparison cache). Tests: `src/assessments.int.test.ts` 17 (RLS and the policy on all ten tables, append-only grants, cross-workspace FKs, the practice check, one current per session, policy versions and KV008, the effective policy, question-bank versions, store and supersede, decisions beside drafts, D9, report revisions and KV009, candidate deletion and practice-session cascades, a fast-check isolation property). Results: database integration 140 pass (2 skipped as before); the migration hook's web isolation suite 254 pass.
  - Verify: `pnpm db:migrate && pnpm --filter @ii/database test:integration`
  - _Requirements: 1.3, 6.5, 7.4, 10.1, D1, D9_

- [ ] 3. Company policy: API, settings UI, planner hook; consent check
  - [x] 3.1 Services and routes for workspace and role policy (design.md API); audit `policy.updated` with version numbers only; recruiter toggle owner-only (D6)
  - [x] 3.2 Settings → Assessment policy page and the role page's policy tab (weights per competency of the current rubric, threshold, must-haves, knock-outs, languages, rules, history)
  - [ ] 3.3 Question-bank answers: route and an editor on the question-bank document page
  - [x] 3.4 Spec 05's `loadPolicy` reads the effective policy (must-haves and rules reach the planner); the plan records the policy version
  - [x] 3.5 Req 9: confirm spec 06 covers notice, consent mode and the consent record (no new table); the report header reads it
  - [x] 3.6 Tests: isolation suite entries for every new route; permissions per role; a policy save creates version n+1 and earlier scores keep theirs
  - Status (18 Nov 2026): done except the question-bank editor screen (3.3 in part). 3.1: `server/services/policies.ts` and routes `GET/PUT …/policy`, `GET/PUT …/roles/:roleId/policy` (withApi permission `workspace.read` / `roles.read`; `canEditPolicy` in the service because the recruiter rule depends on the workspace policy; recruiters never change the switch; role weights and must-haves must belong to the role; a stale `baseVersion` is `CONFLICT`); audit `policy.updated` with level and version only. 3.2: Settings → "Assessment policy" (threshold slider in 5 % steps, knock-outs, CEFR languages, rules, the owner-only recruiter switch, version history) and the role page's "Assessment policy" tab (weights per competency of the latest published rubric with each one's share, must-haves defaulting to the `must` requirements, role criteria, what comes from the workspace, the version in force); screenshots `docs/kiro/media/spec-03-policy-*.png` (1440 px and 390 px; `node tests/e2e/capture-policy.mjs`). 3.3: `GET/PUT …/question-bank/answers` (versioned key points; the document must be a question bank of the workspace); the editor waits for a question-bank screen, which doesn't exist yet (spec 02 built the knowledge base without UI). 3.4: `dbPolicyLoader` is the planner's default: the effective must-haves and rules reach the question writer, and plans record the effective version ("<workspace>.<role>"; the plan schema accepts spec 05's integers too). 3.5: Req 9 is covered by spec 06 (notice versions with consent mode, the desktop consent gate, `interview_consents` with who, when, notice version and mode); the report header reads it (task 6). 3.6: six entries in the web isolation suite; `test/policies.int.test.ts` 7 (defaults, version 1, audit without text, conflict, the recruiter switch, invalid input, role policy and the effective policy, foreign IDs refused, hiring manager assigned roles only, interviewer 403); a prep integration case with a saved policy and no loader.
  - Verify: `pnpm --filter @ii/web test && pnpm --filter @ii/web test:integration && pnpm --filter @ii/ai test:integration`
  - _Requirements: 1, 9, 10.1, 10.2_

- [ ] 4. Agents, prompts and the fake provider
  - [ ] 4.1 Pure code first: question–answer pairing (D2), key-point source matching (D3), language competencies (D10), the evidence validator (quotes located in segments or CV, IDs, limits), report assembly around the writer's text, fixed neutral wording for points to clarify; unit tests
  - [ ] 4.2 Registry entries, prompts (`packages/ai/prompts/assessment/*`) and strict output schemas for the nine agents in design.md; untrusted-data rule; no candidate name in any input
  - [ ] 4.3 Fake-provider handlers for every agent (deterministic, built from the rendered input's IDs and quotes) so the whole flow runs with `AI_FAKE=1`
  - [ ] 4.4 Tests: each agent's input rendering contains no name or demographic field; schema rejects extra fields; the comparison schema has no preference field
  - Verify: `pnpm --filter @ii/ai test`
  - _Requirements: 2, 3, 4, 5, 7, 8, 13.1, 14.2_

- [ ] 5. Analysis workflow and worker
  - [ ] 5.1 `assessment.analyse` graph per design.md (load, pair, bounded fan-out, validate, draft score, report, critic with one repair, fairness guard, store); checkpointed; `WORKFLOW_SPECS` entry with budget
  - [ ] 5.2 Degraded outputs on assessor failure; failure codes; superseding on re-run (D1)
  - [ ] 5.3 Worker: `assessment.start` job, enqueued on session completion (desktop complete, practice end) per D15; idempotent
  - [ ] 5.4 Workflow integration tests on the fake provider: full run stores every part with validated quotes; invalid quotes dropped and counted; critic fail → repair → `needs_review`; one assessor failing → "Not assessed: analysis failed" and the run succeeds; budget spent → failed, earlier assessment intact; practice session → practice assessment with a draft score only
  - Verify: `pnpm --filter @ii/ai test:integration && pnpm --filter @ii/worker test:integration`
  - _Requirements: 4.5, 7, 11, 12_

- [ ] 6. Review API and UI (web)
  - [ ] 6.1 Routes per design.md: get assessment (by viewer, D7), start/re-run, verdict override, rating open/confirm/change (reason), accept all (FR-611 gate), policy-check result, report edit (revision) and approve (all ratings confirmed); confirmed score recomputed in code on every change; audit events (Req 10.2)
  - [ ] 6.2 Interview page "Assessment" section (state, run, try again, open review); review page on real data (answer review, ratings with quotes and anchors, policy checks, draft and confirmed score with breakdown and coverage, report editor, approve); quotes link to the transcript
  - [ ] 6.3 Reports list and report page on real data; board shows Completed once the report is approved
  - [ ] 6.4 Confirmed score in candidate and role lists (sortable, never highlighted); comparison selection and grid with the comparison summary (D14)
  - [ ] 6.5 Practice review page; the practice room links to it after End (D13)
  - [ ] 6.6 Tests: isolation entries for every route; viewer matrix (interviewer assigned/unassigned, recruiter, owner, hiring manager sees approved only and never the draft score); reason required; accept-all gate; approve gate; approved report immutable and edit starts a new version; component tests for score breakdown and the review states; screenshots at 1440 and 390 px
  - Verify: `pnpm --filter @ii/web test && pnpm --filter @ii/web test:integration && pnpm --filter @ii/web typecheck`
  - _Requirements: 2.4, 6, 7, 8, 11.2, 12, 13.2, 14.1_

- [ ] 7. Evals and fairness
  - [ ] 7.1 Synthetic datasets in `evals/datasets/`: answer evaluator (Q&A with key points and known verdicts), CV consistency (planted contradictions), competency assessor, communication fairness pairs (same content, non-native phrasing and fillers removed/added), report writer (unsupported-claim traps for the critic)
  - [ ] 7.2 Deterministic metrics on recorded fixtures in `pnpm eval --fixtures` (the prompt-change hook runs them); live runs on demand with a budget (**⚠ paid call: ask first**)
  - Verify: `pnpm eval --fixtures`
  - _Requirements: 10.3_

- [ ] 8. End to end and exit gate
  - [ ] 8.1 `@fake` E2E: a practice interview → End → the practice review appears with verdicts, ratings, a draft score and a report; the seeded finished interview → Run analysis → review → confirm every rating with one change and a reason → confirmed score updates → approve → the board shows Completed and the hiring manager sees the approved report and confirmed score only
  - [ ] 8.2 Exit gate (requirements.md): every criterion covered by a ticked task; the mock interview end to end on the fake provider; the same on OpenAI (**⚠ paid call: ask first**); report results, gaps and the next task
  - Verify: `pnpm test:e2e:fake`
  - _Requirements: all_
