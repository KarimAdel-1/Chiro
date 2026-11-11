# Design: Assessment Agents, Candidate Score and Company Policy

Builds on `packages/ai` (spec 02). Catalogue and formula: `docs/product/agents.md`.

## Analysis workflow (LangGraph, runs in `apps/worker`)

```
interview.completed (transcript final)
  → load context (code): rubric version, policy version, CV profile, questions asked, transcript
  → fan-out (bounded):
       answer evaluator (per question)
       CV consistency checker
       competency assessors (one per competency, incl. communication; language if required)
       company policy agent (must-haves, knock-outs)
  → evidence validator (code): IDs exist, quotes match transcript/CV
  → fairness guard + critic (one repair, then "needs review")
  → draft score (code)
  → report writer → critic → fairness guard
  → store drafts → notify interviewer (status: awaiting review)
human review (web): accept / override verdicts and ratings → confirmed score recomputed (code)
  → approve report → audit
```

Checkpointed after every node; a failed assessor degrades to "Not assessed: analysis failed".

## Data model (tenant-owned, RLS, composite FKs to the interview/application)

```
hiring_policies          id, workspace_id, role_id?, version, weights jsonb, coverage_threshold,
                         must_haves jsonb, knock_outs jsonb, languages jsonb, rules jsonb, created_by, created_at
question_bank_answers    id, workspace_id, question_id, key_points jsonb, version
answer_evaluations       id, workspace_id, interview_id, question_ref, verdict, answer_segment_ids,
                         right text, missing text, confidence, agent_version,
                         human_verdict?, human_note?, reviewed_by?, reviewed_at?
cv_consistency_checks    id, workspace_id, interview_id, cv_fact_id, result, cv_quote, transcript_segment_ids
competency_ratings       (extends M6) proposed_level, confirmed_level?, rationale, evidence jsonb, limitations
policy_checks            id, workspace_id, application_id, criterion_id, result, evidence jsonb
candidate_scores         id, workspace_id, application_id, kind ('draft'|'confirmed'), score?, coverage,
                         breakdown jsonb, formula_version, policy_version, computed_at
candidate_notices        id, workspace_id, interview_id, notice_version, consent_mode, confirmed_by, confirmed_at
```

## Score module (`packages/shared/scoring`, pure functions)

```ts
type Level = "below" | "partially_meets" | "meets" | "exceeds" | "not_assessed";
const POINTS = { below: 25, partially_meets: 50, meets: 75, exceeds: 100 } as const;

function computeScore(input: {
  ratings: { competencyId: string; level: Level }[];
  weights: Record<string, number>; // from the policy version
  coverageThreshold: number; // 0..1
}): {
  score: number | null; // null => "Insufficient evidence"
  coverage: number; // 0..1
  breakdown: { competencyId: string; level: Level; points: number | null; weight: number }[];
  formulaVersion: "1";
};
```

Knock-out flags come from `policy_checks` and are displayed beside the score; they never change it.

## Agents (registry entries)

| Agent                  | Tier     | Output schema (Zod)                                                        |
| ---------------------- | -------- | -------------------------------------------------------------------------- |
| answer-evaluator       | advanced | `{ questionRef, verdict, answerSegmentIds[], right, missing, confidence }` |
| cv-consistency         | balanced | `{ cvFactId, result, transcriptSegmentIds[], note }`                       |
| competency-assessor    | advanced | `{ competencyId, level, rationale, evidence[], limitations[] }`            |
| communication-assessor | advanced | same as competency-assessor; prompt restricted to content criteria         |
| policy-agent           | balanced | `{ criterionId, result, evidence[] }`                                      |
| report-writer          | balanced | report sections with `evidence[]` per claim                                |
| critic                 | advanced | `{ pass, issues[] }`                                                       |
| comparison-agent       | balanced | per competency differences with evidence; no preference field exists       |

The comparison agent's schema deliberately has no field for a recommendation.

## API (all through `withApi`)

- `GET/PUT /api/v1/workspaces/:id/policies` (+ per role), versioned writes.
- `GET /api/v1/workspaces/:id/interviews/:interviewId/assessment` (drafts + confirmations).
- `PATCH …/answer-evaluations/:id`, `PATCH …/ratings/:id` (confirm/override, audited).
- `POST …/reports/:id/approve`.
- `GET …/applications/:id/score` (confirmed only for non-interviewers).

## Testing

- Unit: score formula (equal and custom weights, exclusions, threshold, rounding, empty).
- Workflow: fake provider scripts for each agent, including invalid evidence, critic failures, assessor failure → degraded output.
- Isolation: every new endpoint in the tenant-isolation suite.
- Evals: verdict accuracy on synthetic Q&A with key points; fairness pairs (same content, different phrasing/fluency) must yield the same communication rating.
