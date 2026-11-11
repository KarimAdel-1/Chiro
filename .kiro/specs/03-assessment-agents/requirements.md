# Requirements: Assessment Agents, Candidate Score and Company Policy

## Introduction

After an interview, specialised agents review it and draft everything the interviewer needs to decide quickly: which answers were right or wrong, whether the answers support the CV, a proposed rating per competency (including communication and, when required, language), the company's policy checks, a report and an explainable 0–100 score. **Every output is a draft; the interviewer and hiring team make every decision.**

Sources of truth:

- #[[file:docs/product/agents.md]] (catalogue, communication boundaries, score formula, company policy)
- #[[file:docs/product/spec.md]] (§4 E–F, M6–M8, M15–M16, §7, §10)
- #[[file:.kiro/specs/02-ai-engine/requirements.md]] (engine this spec builds on)

**Depends on:** Phase 0 foundation, the AI engine (02), roles/rubrics/candidates (Phase 1), interviews with transcripts (Phase 3).

**Exit gate:** for a recorded mock interview, the analysis workflow produces an answer review, CV consistency results, proposed ratings, policy checks, a draft score and a report; the interviewer confirms or changes items; the confirmed score and approved report update accordingly; every claim is cited; nothing is decided automatically; all of it is tenant-isolated and tested on a fake provider.

## Out of scope

- The live copilot (Phase 3 spec). The answer evaluator's live preview is P1.
- Fairness monitoring dashboards (P1), interviewer coach (P1).

## Requirements

### Requirement 1: Company hiring policy

**User story:** As a workspace owner, I want to set how we assess candidates, so that the agents and the score reflect our priorities.

#### Acceptance criteria

1. Owners SHALL configure, per workspace with per-role overrides: competency weights, coverage threshold (default 60%), must-have requirements, knock-out criteria, required languages with levels, and custom assessment rules in plain language.
2. Question-bank entries SHALL accept optional expected answers or key points.
3. WHEN a policy changes THEN a new version SHALL be created; existing scores and reports SHALL keep the version they used.
4. Policy edits SHALL be audited and permission-gated (owner, or recruiter if granted).

### Requirement 2: Answer evaluator

**User story:** As an interviewer, I want to see which answers were correct, partially correct or wrong, so that I don't have to re-listen to the interview.

#### Acceptance criteria

1. For each question asked, the system SHALL draft a verdict: `correct`, `partially_correct`, `incorrect`, `unclear`, or `not_applicable` (behavioural or opinion questions).
2. Each verdict SHALL include the answer quote (validated against the transcript), what was right, what was missing or wrong, and a confidence level.
3. WHEN the question bank has an expected answer or key points THEN the evaluator SHALL use them and say so; otherwise it SHALL evaluate against the rubric and role requirements.
4. The interviewer SHALL be able to accept or override each verdict with an optional note; overrides SHALL be stored separately from the AI verdict and audited.

### Requirement 3: CV consistency

**User story:** As an interviewer, I want to know whether the candidate's answers support what the CV claims.

#### Acceptance criteria

1. For each CV claim, the system SHALL draft `supported`, `contradicted` or `not_discussed`, with the CV quote and the transcript quote.
2. Wording SHALL be neutral (e.g. "Answer describes a team of 2; CV mentions leading 5"), never accusatory.

### Requirement 4: Competency assessment, including communication and language

**User story:** As an interviewer, I want a proposed level for every competency with evidence, so that I can confirm quickly.

#### Acceptance criteria

1. One assessor per competency SHALL run in parallel (bounded concurrency) and propose a rubric level with rationale, supporting and contradicting quotes, and limitations; insufficient evidence SHALL yield `not_assessed`.
2. Communication SHALL be assessed from transcript content only (clarity, structure, relevance, explaining complex ideas, answering the question asked).
3. The system SHALL NOT use audio characteristics (accent, tone, pitch, pace, pauses, filler words) or video for any assessment.
4. Language proficiency SHALL be assessed only WHEN the role defines a required language and level, and only against that level.
5. A failed assessor SHALL degrade to "Not assessed: analysis failed", clearly labelled, without failing the whole report.

### Requirement 5: Company policy checks

**User story:** As a recruiter, I want to see whether each candidate meets our must-haves and knock-out criteria.

#### Acceptance criteria

1. For each must-have and knock-out criterion, the system SHALL draft `met`, `not_met` or `unknown`, with evidence.
2. Knock-out results SHALL be shown as flags; they SHALL NOT reject, filter or hide a candidate.

### Requirement 6: Candidate score (0–100)

**User story:** As a hiring team, I want one explainable number per candidate, so that we can scan and sort quickly without losing the detail.

#### Acceptance criteria

1. The score SHALL be computed by deterministic code per agents.md §3: confirmed rating points (Below 25, Partially meets 50, Meets 75, Exceeds 100) weighted by the policy's competency weights over assessed competencies; `not_assessed` excluded.
2. Coverage SHALL be the weight share of assessed competencies; below the policy threshold the score SHALL display "Insufficient evidence".
3. The score SHALL always be shown with its per-competency breakdown, weights and coverage, each linked to evidence.
4. A **draft score** from proposed ratings SHALL be visible only to the interviewer during review; the **confirmed score** from confirmed ratings SHALL be the only one shown elsewhere.
5. Each stored score SHALL record the formula version, weights and policy version.
6. Users MAY sort by the confirmed score; the system SHALL NOT auto-shortlist, auto-reject or highlight a "top candidate".
7. The scoring code SHALL NOT receive demographic data.

### Requirement 7: Report writer and critic

**User story:** As an interviewer, I want a complete draft report that I can trust and edit.

#### Acceptance criteria

1. The report SHALL include: summary, answer review, CV consistency, competency ratings, communication (and language if required), skills, job fit against the requirements, policy checks, the score breakdown, strengths, concerns, and open questions for the next round.
2. Every claim SHALL cite evidence; the critic SHALL check every draft against its evidence and the policy before it is shown; failures get one repair, then "needs review".
3. The fairness guard SHALL check every report sentence about the candidate; blocked sentences are removed and counted.
4. Reports SHALL stay drafts until approved; approved versions are immutable.

### Requirement 8: Comparison agent

**User story:** As a hiring manager, I want a summary of how candidates differ, without the tool choosing for me.

#### Acceptance criteria

1. The comparison agent SHALL summarise differences per competency across selected candidates, with evidence links and missing evidence shown.
2. It SHALL NOT name a preferred candidate or recommend hire/reject; the fairness guard SHALL block such output.

### Requirement 9: Candidate notice and consent

**User story:** As a company, I want informing candidates to be effortless and provable.

#### Acceptance criteria

1. Workspaces SHALL have an editable notice for interview invitations and a short start-of-interview script, with defaults.
2. Workspaces SHALL choose a consent mode: `notice_only` or `explicit_agreement`.
3. The desktop app SHALL block capture until the interviewer confirms; the system SHALL record who, when, notice version and consent mode.

### Requirement 10: Isolation, audit and testing

#### Acceptance criteria

1. All new tables SHALL be tenant-owned with RLS and covered by the tenant-isolation suite.
2. Audit events SHALL be written for verdict overrides, rating confirmations/changes, score confirmation, policy changes, notice confirmations and report approvals.
3. Unit tests SHALL cover the score formula (weights, exclusions, coverage threshold, rounding, knock-out flags); workflow tests SHALL run on the fake provider; evals SHALL include fairness cases (accented/non-native transcripts must not lower communication ratings when content is equivalent).
