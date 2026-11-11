# Implementation Plan: Assessment Agents, Candidate Score and Company Policy

Run each task's verification and report results. Paid model calls only with explicit approval.

- [ ] 1. Score module
  - [ ] 1.1 `computeScore` pure function per design.md (formula v1) with exhaustive unit tests
  - [ ] 1.2 Knock-out flag derivation from policy checks (display only)
  - _Requirements: 6_

- [ ] 2. Company policy
  - [ ] 2.1 `hiring_policies` + `question_bank_answers` tables (RLS), versioned writes, audit
  - [ ] 2.2 Policy endpoints and settings UI (weights, threshold, must-haves, knock-outs, languages, rules)
  - [ ] 2.3 Tenant-isolation coverage for the new endpoints
  - _Requirements: 1, 10_

- [ ] 3. Candidate notice and consent
  - [ ] 3.1 Notice templates and consent mode per workspace; defaults
  - [ ] 3.2 `candidate_notices` record written by the desktop app's consent step; capture blocked without it
  - _Requirements: 9_

- [ ] 4. Agents (registry entries, prompts, schemas, fake-provider fixtures)
  - [ ] 4.1 answer-evaluator · 4.2 cv-consistency · 4.3 competency-assessor · 4.4 communication-assessor
  - [ ] 4.5 policy-agent · 4.6 report-writer · 4.7 critic · 4.8 comparison-agent (no recommendation field)
  - _Requirements: 2, 3, 4, 5, 7, 8_

- [ ] 5. Analysis workflow
  - [ ] 5.1 LangGraph graph per design.md: context load, bounded fan-out, evidence validation, critic, fairness guard, draft score, report
  - [ ] 5.2 Degraded outputs on assessor failure; resume from checkpoint
  - _Requirements: 4.5, 7_

- [ ] 6. Review UI (web)
  - [ ] 6.1 Answer review with accept/override
  - [ ] 6.2 Ratings review; confirmed score recomputed live with breakdown and coverage
  - [ ] 6.3 Report editor and approval
  - [ ] 6.4 Candidate list sortable by confirmed score; comparison grid with the comparison agent's summary
  - _Requirements: 2.4, 6, 7, 8_

- [ ] 7. Evals and fairness
  - [ ] 7.1 Synthetic datasets: Q&A with key points; CV/answer contradictions; communication fairness pairs
  - [ ] 7.2 Deterministic metrics in CI on recorded fixtures; live evals on demand with a budget
  - _Requirements: 10.3_

- [ ] 8. Exit gate
  - Run the mock interview end to end on the fake provider and (with approval) on OpenAI; report results, gaps and the next task.
