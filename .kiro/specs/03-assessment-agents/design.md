# Design: Assessment Agents, Candidate Score and Company Policy

**Revision 2 (18 Nov 2026).** Builds on `packages/ai` (spec 02), the interview plan (spec 05) and sessions, transcripts, clashes and practice (spec 06). Catalogue and formula: `docs/product/agents.md`. Decisions D1–D18: `requirements.md`.

> **Later changes (29 Nov 2026):** ADR-029 (languages), ADR-030 (the AI's ratings count straight away), ADR-032 (final transcript from the recording), ADR-033 (exchanges and guidance), ADR-035 (one call for all competencies, cheaper tiers) and D39 (reports not held back for approval) changed parts of this design. They are listed in `requirements.md` under "Later changes" and noted below where they apply.

## Overview

```
session completed (desktop upload done, or practice ended)       D15
  → worker job assessment.start {workspaceId, sessionId}
  → workflow run "assessment.analyse" (LangGraph, worker, checkpointed after every node)
      load (code)        session, transcript, speakers, interview/application or practice persona,
                         rubric version, effective policy version, CV facts, plan items,
                         asked suggestions, live clashes, question-bank answers
      pair (code)        question–answer pairs (D2), key-point source per pair (D3)
      fan-out (≤ 4 at a time, D4)
        answer evaluator     batches of ≤ 6 pairs
        cv consistency       one call (claims = CV facts that carry a span)
        competency assessor  one per rubric competency (communication uses its own prompt)
        language assessor    one per required language (D10)
        policy agent         one call: must-haves + knock-outs (D11)
      validate (code)    IDs exist, quotes found in the transcript/CV, enum values, word limits;
                         invalid items dropped and counted; failed assessor → not_assessed/failed
      draft score (code) computeScore over proposed levels (formula v1)
      report writer      sections with evidence per claim
      critic             pass | issues → one repair → else needs_review
      fairness guard     every rationale and report sentence; blocked removed and counted
      store              assessment status needs_review; audit assessment.ready
human review (web)       verdicts, ratings, policy checks → confirmed score recomputed in code
  → approve report       version frozen; audit report.approved; board shows Completed
```

> **Later changes (29 Nov 2026):** with a recording, the worker job `transcript.final` runs first and then starts the analysis (ADR-032); `pair` is preceded by the `assessment.exchanges` agent, with this pairing as the fallback (ADR-033); one `assessment.competencies` call replaces the per-competency assessors (ADR-035); and `store` also writes the confirmed ratings and confirmed score from the AI's levels (ADR-030).

A failed assessor never fails the run (Req 4.5). Load failures, a spent budget or cancellation fail the run with a code; earlier assessments stay as they were.

## Data model (migration `0015_assessments.sql`)

All tables are tenant-owned: `workspace_id`, composite FKs `(workspace_id, …)`, the `0006`-style RLS policy loop, minimal grants. Enums mirror `packages/validation` constants.

```
hiring_policies          id, workspace_id, role_id NULL (NULL = workspace policy), version int ≥ 1,
                         coverage_threshold numeric(3,2) NULL (workspace row: NOT NULL, default 0.60),
                         weights jsonb {competencyId: int 1..10} (role rows only),
                         must_haves jsonb [requirementId] NULL (NULL = the role's `must` requirements),
                         knock_outs jsonb [{id, text ≤ 300}] ≤ 10,
                         languages jsonb [{id, language ≤ 40, level A1..C2}] ≤ 5,
                         rules jsonb [{id, text ≤ 300}] ≤ 20,
                         recruiters_can_edit bool (workspace row only),
                         created_by, created_at
                         UNIQUE (workspace_id, role_id, version) NULLS NOT DISTINCT; rows immutable (trigger, SQLSTATE KV008)
question_bank_answers    id, workspace_id, kb_document_id, chunk_ref text, key_points jsonb [text ≤ 160] 1..6,
                         version, created_by, created_at       (latest version per chunk_ref is current)
assessments              id, workspace_id, session_id, interview_id NULL, application_id NULL,
                         practice bool, rubric_version_id, policy_id NULL (hiring_policies row used),
                         workflow_run_id NULL, status assessment_status, error_code NULL,
                         superseded_at NULL, opened jsonb [ratingId] (FR-611), counts jsonb (dropped/blocked),
                         created_at, updated_at
                         CHECK practice = (interview_id IS NULL AND application_id IS NULL)
answer_evaluations       id, workspace_id, assessment_id, position, question_text, question_segment_ids uuid[],
                         answer_segment_ids uuid[], answer_quote, plan_item_id NULL, suggestion_id NULL,
                         key_point_source ('bank'|'plan'|'suggestion'|'rubric'), verdict, right, missing,
                         confidence ('low'|'medium'|'high'), failed bool,
                         human_verdict NULL, human_note NULL, reviewed_by NULL, reviewed_at NULL
cv_consistency_checks    id, workspace_id, assessment_id, fact_id text, result, cv_quote, transcript_quote NULL,
                         transcript_segment_ids uuid[], note, failed bool
competency_ratings       id, workspace_id, assessment_id, target ('competency'|'language'),
                         competency_id NULL, language_id NULL, label, weight int,
                         proposed_level, rationale, evidence jsonb [{segmentIds, quote, supports bool}],
                         anchor_level NULL, limitations jsonb [text], failed bool,
                         confirmed_level NULL, change_reason NULL, confirmed_by NULL, confirmed_at NULL
policy_checks            id, workspace_id, assessment_id, criterion ('must_have'|'knock_out'),
                         criterion_id text, label, result, evidence jsonb, failed bool,
                         human_result NULL, reviewed_by NULL, reviewed_at NULL
candidate_scores         id, workspace_id, assessment_id, application_id NULL, kind ('draft'|'confirmed'),
                         score int NULL, coverage numeric(4,3), breakdown jsonb, knock_out_flags jsonb,
                         formula_version text, policy_id NULL, computed_at
                         UNIQUE (assessment_id, kind)
assessment_reports       id, workspace_id, assessment_id, version int, status ('draft'|'needs_review'|'approved'),
                         ai_sections jsonb, sections jsonb, critic jsonb {pass, issues[]}, blocked int,
                         edited_by NULL, edited_at NULL, approved_by NULL, approved_at NULL, created_at
                         UNIQUE (assessment_id, version); approved rows immutable (trigger, SQLSTATE KV009)
comparison_summaries     id, workspace_id, role_id, application_ids uuid[], input_hash, output jsonb,
                         workflow_run_id, created_at       UNIQUE (workspace_id, input_hash)
```

Enums: `assessment_status` (`needs_review`, `approved`, `superseded`: the row is written when the run stores its results; the view adds `queued`, `running` and `failed` from the workflow run, as spec 05 does for plans); `answer_verdict` (five values, Req 2.1); `cv_check_result` (`supported`, `contradicted`, `not_discussed`); `rating_level` (`below`, `partially_meets`, `meets`, `exceeds`, `not_assessed`); `policy_result` (`met`, `not_met`, `unknown`); `report_status` (`draft`, `needs_review`, `approved`).

Notice and consent (Req 9) stay in spec 06's `notice_versions`, `workspace_capture_settings` and `interview_consents`; the report reads them.

Deleting a candidate deletes their applications and, by cascade, assessments of real interviews. Practice assessments cascade from the practice session and go with spec 06's practice purge.

## Score module (`packages/shared/src/scoring.ts`, pure)

```ts
export const SCORE_FORMULA_VERSION = "1";
export const LEVEL_POINTS = { below: 25, partially_meets: 50, meets: 75, exceeds: 100 } as const;

export function computeScore(input: {
  ratings: { id: string; level: RatingLevel | null; weight: number }[]; // null = unconfirmed
  coverageThreshold: number; // 0..1
}): {
  score: number | null; // null => "Insufficient evidence" (or nothing assessed)
  coverage: number; // 0..1, three decimals
  assessedWeight: number;
  totalWeight: number;
  breakdown: { id: string; level: RatingLevel | null; points: number | null; weight: number }[];
  formulaVersion: "1";
};
export function knockOutFlags(checks: { id: string; label: string; result: PolicyResult | null }[]);
```

Rules: weights are positive integers; `not_assessed` and `null` are excluded and count toward `totalWeight` only; score = round-half-up(Σ w·p / Σ w assessed); coverage below the threshold, or no assessed weight, gives `score: null`. Only a confirmed `not_met` knock-out becomes a flag. The function takes no names, demographics or text.

**Properties (fast-check):** score within 25..100 when not null; adding a `not_assessed` rating never changes the score; scaling every weight by k leaves score and coverage unchanged; raising one level never lowers the score; coverage = 1 when all are assessed; permuting ratings changes nothing.

## Agents (registry entries in `packages/ai/src/workflows/assessment-agents.ts`, prompts in `packages/ai/prompts/assessment.<name>/v<n>.md`)

All output schemas are strict Zod objects with flat sources the code turns into references and validates. No schema has a score, ranking, recommendation or hire field except the rating `level` (rubric level). Inputs never contain the candidate's name.

| Agent ID                            | Tier     | Output (per call)                                                                                                              |
| ----------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------ |
| `assessment.answer_evaluator`       | advanced | `{ answers: [{ pairIndex, verdict, answerQuote, right ≤ 40 words, missing ≤ 40 words, confidence }] }`                         |
| `assessment.cv_consistency`         | balanced | `{ checks: [{ factId, result, transcriptQuote \| null, note ≤ 30 words }] }`                                                   |
| `assessment.competency_assessor`    | advanced | `{ level, anchorLevel \| null, rationale ≤ 80 words, evidence: [{ quote, supports }] ≤ 6, limitations: [text] ≤ 3 }`           |
| `assessment.communication_assessor` | advanced | same as the competency assessor; prompt limited to content criteria (Req 4.2–4.3)                                              |
| `assessment.language_assessor`      | advanced | same shape, judged only against the stated CEFR level (D10)                                                                    |
| `assessment.policy_agent`           | balanced | `{ checks: [{ criterionId, result, evidence: [{ quote, source: "transcript" \| "cv" }] ≤ 3 }] }`                               |
| `assessment.report_writer`          | balanced | `{ sections: { summary, strengths[], concerns[], jobFit[], openQuestions[] } }`, each item `{ text ≤ 40 words, evidence[] }`   |
| `assessment.critic`                 | advanced | `{ pass, issues: [{ section, index, code, detail ≤ 30 words }] }` (codes: UNSUPPORTED, QUOTE_MISMATCH, POLICY, BIASED_WORDING) |
| `assessment.comparison`             | balanced | `{ competencies: [{ competencyId, differences ≤ 60 words, perCandidate: [{ applicationKey, evidence[], missing bool }] }] }`   |

Prompt IDs differ from agent IDs. As built (29 Nov 2026): `assessment.answer_evaluator` uses prompt `assessment.answers` v2 (ADR-033), `assessment.cv_consistency` v1, `assessment.competency_assessor` `assessment.competency` v2 (ADR-033), `assessment.communication_assessor` `assessment.communication` v1, `assessment.language_assessor` `assessment.language` v1, `assessment.policy_agent` `assessment.policy` v2 (D18), `assessment.report_writer` `assessment.report` v2 (D17), `assessment.critic` `assessment.critic` v2 (D17), `assessment.comparison` v1.

> **Later changes (29 Nov 2026):** two agents were added: `assessment.exchanges` (balanced, prompt `assessment.exchanges` v1) groups the transcript into exchanges (ADR-033), and `assessment.competencies_assessor` (advanced, prompt `assessment.competencies` v1) rates all of the role's competencies in one call; the workflow uses it instead of the per-competency `assessment.competency_assessor`, which stays registered (ADR-035). The critic and the communication assessor moved to the balanced tier (ADR-035). The evaluator's output also carries `guidance` and what the interviewer supplied (ADR-033). All AI text follows the language the candidate spoke (ADR-029).

Quotes are located by code (`locateQuote`, spec 02) in the session's segment texts (or the CV text for CV quotes) and stored with segment IDs; a quote that can't be found is dropped (`QUOTE_NOT_FOUND`). The competency assessor's "Not assessed" is a level, never a low level (FR-603).

Report sections assembled by code around the writer's text: header (candidate, role, round, date, interviewer, consent outcome and notice version), summary, answer review (from `answer_evaluations`), points to clarify (contradicted CV checks + live clashes, fixed neutral wording), competency ratings incl. communication and language, policy checks, score breakdown, strengths, concerns, job fit per requirement, open questions for the next round, transcript limitations (pending speakers, reconnects, paused time).

Fake provider (`AI_FAKE=1`): deterministic handlers for every agent built from the IDs and quotes in the rendered input, so the review screens and E2E work with no key.

## Workflow (`packages/ai/src/workflows/assessment.ts`)

- `WORKFLOW_SPECS["assessment.analyse"]`: input `{ sessionId }`, budget $0.60 (D, Req 11.4), `maxConcurrency: 4`.
- Nodes: `load`, `pair`, `evaluate_answers`, `cv_consistency`, `assess` (competencies and languages), `policy`, `validate`, `draft_score`, `report`, `critic`, `repair_report`, `fairness`, `store`. Failed fan-out items set `failed = true` and the item's level/result to `not_assessed`/`unknown` with the label "Not assessed: analysis failed".
- Store is one transaction: the new assessment's rows, `candidate_scores(kind = 'draft')`, `assessment_reports` v1, status `needs_review`, earlier non-superseded assessment of the session marked `superseded`.
  > **Later change (29 Nov 2026):** store also sets each rating's confirmed level to the AI's level (`confirmed_by` null) and writes `candidate_scores(kind = 'confirmed')` equal to the draft; see ADR-030.
- As built, the graph has four checkpointed nodes: `load`, `analyse` (pairing, the agents, validation and the draft score), `write_report` (writer, critic, one repair, fairness guard) and `store`.
- `WorkflowError` codes: `ASSESSMENT_NOT_FOUND`, `ASSESSMENT_NOT_COMPLETED`, `ASSESSMENT_NO_TRANSCRIPT`, `ASSESSMENT_NO_SPEAKERS`, `ASSESSMENT_NO_RUBRIC`, plus the engine's `BUDGET_EXCEEDED`, `RUN_CANCELLED`.
- Comparison: `WORKFLOW_SPECS["assessment.compare"]`, input `{ roleId, applicationIds (2..5) }`, budget $0.15, inputs = confirmed ratings, rationales and evidence quotes only.

## Worker

- `JOBS.assessmentStart = "assessment.start"` `{ workspaceId, sessionId }`: enqueued by the session-complete path (desktop `complete` and practice end) when the transcript has a candidate segment and AI isn't disabled; starts the workflow run with an idempotency key `assessment:<sessionId>:auto`.
- The policy loader (`loadPolicy`) of spec 05 is implemented from `hiring_policies` as `dbPolicyLoader` (must-haves and rules reach the planner).
- A 5-minute sweep enqueues completed sessions of the last 48 hours that have transcript text but no assessment or run.
  > **Later change (29 Nov 2026):** with a transcription model configured, a completed session first goes to `transcript.final`, which then starts the analysis; see ADR-032.

## API (all through `withApi`)

| Method and path (`/api/v1/workspaces/:workspaceId/…`)          | Permission                                  | Notes                                                                       |
| -------------------------------------------------------------- | ------------------------------------------- | --------------------------------------------------------------------------- |
| `GET policy`, `PUT policy`                                     | `roles.read` / `policies.edit`              | workspace policy; `PUT` writes a new version; audit `policy.updated`        |
| `GET roles/:roleId/policy`, `PUT roles/:roleId/policy`         | `roles.read` / `policies.edit`              | role policy and the effective policy                                        |
| `GET sessions/:sessionId/assessment`                           | `assessments.review` or `assessments.read`  | drafts for reviewers; approved report + confirmed score for hiring managers |
| `POST sessions/:sessionId/assessment` `{ discardReview? }`     | `assessments.review`                        | start or re-run (D1); 409 `ASSESSMENT_REVIEWED` without `discardReview`     |
| `PATCH assessments/:id/answers/:answerId` `{ verdict, note? }` | `assessments.review`                        | audit `assessment.verdict_overridden`                                       |
| `POST assessments/:id/ratings/:ratingId/open`                  | `assessments.review`                        | records the open (FR-611)                                                   |
| `PATCH assessments/:id/ratings/:ratingId` `{ level, reason? }` | `assessments.review`                        | reason required unless level = proposed; recompute confirmed score          |
| `POST assessments/:id/ratings/accept-all`                      | `assessments.review`                        | 409 `RATINGS_NOT_OPENED` until every rating was opened                      |
| `PATCH assessments/:id/policy-checks/:checkId` `{ result }`    | `assessments.review`                        | recompute knock-out flags                                                   |
| `PUT assessments/:id/report` `{ sections, revision }`          | `assessments.review`                        | edit the current draft (or start version n+1 after approval)                |
| `POST assessments/:id/report/approve` `{ revision }`           | `assessments.review`                        | needs every rating confirmed; audit `report.approved`                       |
| `GET applications/:id/score`                                   | `candidates.read`                           | confirmed score only (D9)                                                   |
| `POST roles/:roleId/comparison` `{ applicationIds }`           | `candidates.read` + not interviewer-limited | runs or reuses the comparison (D14)                                         |
| `GET/PUT question-bank/answers`                                | `policies.edit`                             | key points per question-bank chunk                                          |

As built: the policy and question-bank routes pass `workspace.read` (role policy: `roles.read`) to `withApi`, and the service checks `canEditPolicy` for writes, because the recruiter rule depends on the workspace policy (D6). Routes added during the build: `GET roles/:roleId/comparison`, `GET/POST question-bank` and `PATCH/DELETE question-bank/:questionId` (task 3.3), and `GET interviews/:interviewId/report-pdf` (`assessments.read`, D16).

> **Later changes (29 Nov 2026):** ratings start confirmed at the AI's level, so `accept-all` has nothing left to accept and approval's "every rating confirmed" check is always met (ADR-030); the PDF route also serves unapproved reports, marked "AI report · not reviewed yet" (D39).

New permissions in `packages/shared/src/permissions.ts`: `policies.edit` (owner; recruiter when the workspace policy allows), `assessments.review` (owner, recruiter, interviewer limited to assigned interviews), `assessments.read` (owner, recruiter, hiring manager limited to assigned roles, interviewer for assigned interviews). New error codes with safe messages: `ASSESSMENT_REVIEWED`, `RATINGS_NOT_OPENED`, `RATINGS_UNCONFIRMED`, `REPORT_STALE`, `REPORT_APPROVED`, `ASSESSMENT_RUNNING`.

## Web

- **Interview page** (spec 05/06): an "Assessment" section with the state (Req 11.2), "Run analysis" / "Try again", and "Open review".
- **Review page** `/app/[workspace]/interviews/[interviewId]/review` (and `/app/[workspace]/interviews/practice/[sessionId]/review`): the existing review design on real data (`AssessmentReview` in `apps/web/src/components/app/assessment-review.tsx`): answer review with accept/override, ratings with quotes and the matched anchor (opening a rating records it), "Accept all", policy checks with flags, the draft score while reviewing and the confirmed score with breakdown and coverage (recomputed live by `computeScore`), report editor, Approve. Quotes link to the transcript on the interview page (the `#session` anchor).
- **Reports** list: real reports (reviewers see drafts; hiring managers approved only).
  > **Later change (29 Nov 2026):** hiring managers see unapproved AI reports in the list too, marked "AI report · not reviewed yet"; see D39.
- **Candidates and role lists**: the confirmed score via the existing score cell, sortable; never highlighted.
- **Comparison**: on a role's candidate list, select 2–5 candidates with confirmed scores → a grid per competency with levels, points, weights and evidence links, and the comparison summary.
- **Settings → Assessment policy** and the role page's "Assessment policy" tab: threshold, weights per competency, must-haves, knock-outs, languages, rules, the recruiter toggle (owner only), the version history.
- Practice room: after End, "Open the practice review" when ready (replacing "The review appears when assessment is available").

## Testing

| Layer         | What                                                                                                                                                                                                         |
| ------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Unit          | `computeScore` table tests + properties above; pairing (D2) and key-point source (D3); quote location; schemas (no forbidden fields)                                                                         |
| Integration   | RLS and cross-workspace FKs on every new table; immutability triggers; repositories; policy versioning                                                                                                       |
| Workflow      | fake provider: full run; invalid quotes dropped and counted; critic failure → repair → needs_review; one assessor failing → degraded; budget spent → failed and earlier assessment intact; re-run supersedes |
| Web           | every endpoint in the isolation suite; permissions per role (D7); reason required; accept-all gate; approve gate; approved report immutable; hiring manager sees no draft                                    |
| E2E (`@fake`) | practice → review → confirm → approve; real-interview review from the seeded finished session                                                                                                                |
| Evals         | answer verdicts on synthetic Q&A with key points; CV contradictions; fairness pairs (same content, non-native phrasing) must give the same communication level                                               |
