# Requirements: Assessment Agents, Candidate Score and Company Policy

## Introduction

After an interview, specialised agents review it and draft everything the interviewer needs to decide quickly: which answers were right or wrong, whether the answers support the CV, a proposed rating per competency (including communication and, when required, language), the company's policy checks, a report and an explainable 0–100 score. **Every output is a draft; the interviewer and hiring team make every decision.**

Sources of truth:

- #[[file:docs/product/agents.md]] (catalogue, communication boundaries, score formula, company policy)
- #[[file:docs/product/spec.md]] (§4 E–F, M6–M8, M15–M16, §7, §10)
- #[[file:.kiro/specs/02-ai-engine/requirements.md]] (engine this spec builds on)

**Depends on:** Phase 0 foundation, the AI engine (02), roles/rubrics/candidates (04), interview prep (05), sessions with transcripts and practice (06).

**Revision 2 (18 Nov 2026).** Written against the code that specs 04–06 built: the assessment is keyed by the session (so practice sessions get the same review, ADR-025), questions come from the transcript, notice and consent are spec 06's (Requirement 9 is satisfied there), and the decisions below fill the gaps the first draft left open. Requirements 11–14 are new.

## Later changes (after revision 2)

Accepted decisions that changed the built behaviour after this spec was written. The original text below is kept; notes mark the places. Details: `docs/architecture/decisions.md`.

- **ADR-029 (19 Nov 2026, updated 26 Nov 2026): interview languages.** The analysis and report are written in the language the candidate spoke, with the role's interview language as the fallback; Arabic interviews get English AI text (D37). Quotes stay as spoken.
- **ADR-030 (29 Nov 2026): the AI's ratings count as the score straight away.** When the analysis is stored, each rating's confirmed level is the AI's level (`confirmed_by` null means the AI) and the confirmed score is written at once, equal to the draft. This supersedes "only human-confirmed ratings count" (Req 6.1, 6.4, D9), the "Accept all only after opening every rating" gate (D8, FR-611; the route and gate remain in the code, but nothing is left to accept), and approval waiting for a person to confirm every rating (always met now). Still holds: a person can change any rating (reason required) and override any verdict, the score is recomputed in code with its breakdown and coverage, evidence and change history are kept, approving the report is a person's click and freezes it, and nothing ranks, shortlists or recommends.
- **D39 (29 Nov 2026): reports aren't held back for approval.** The AI's report is available as soon as the analysis is stored, marked "AI report · not reviewed yet" until a person approves it, and the PDF downloads before approval. This supersedes "only approved reports export" (D16) and "hiring managers see approved reports only" (D7, Req 14.1) for the report; approval stays optional and still freezes the version (Req 7.4). As built, hiring managers see unapproved reports in the Reports list, while the review page and PDF still give them approved reports only (`getSessionAssessment` in `apps/web/src/server/services/assessments.ts`).
- **ADR-032 (29 Nov 2026): the final transcript comes from the recording.** With a recording and `STT_MODEL_BATCH`, the worker job `transcript.final` transcribes the recording first and then starts the analysis (D15), which reads those rows (`source = 'recording'`); otherwise the live transcript is used as before.
- **ADR-033 (29 Nov 2026): answers judged with the interviewer's help in view.** The `assessment.exchanges` agent groups the transcript into exchanges (question plus hints, rephrasing and answers); D2's pairing is the fallback. The evaluator (`assessment.answers` v2) reports `guidance` (none, light, substantial); a correct answer after substantial guidance becomes partially correct (enforced in code), and the review shows "With a hint" or "Guided".
- **ADR-035 (29 Nov 2026): fewer tokens.** One call rates all of a role's competencies (`assessment.competencies` v1) instead of one assessor per competency (D4, Req 4.1); communication and required languages keep their own assessors. The critic and communication assessor run on the balanced tier; CV consistency and the policy check read only the candidate's lines; prompt caching and the flex tier for background jobs.

**Exit gate:** for a recorded mock interview, the analysis workflow produces an answer review, CV consistency results, proposed ratings, policy checks, a draft score and a report; the interviewer confirms or changes items; the confirmed score and approved report update accordingly; every claim is cited; nothing is decided automatically; all of it is tenant-isolated and tested on a fake provider.

## Decisions recorded in this spec

Proposed by the implementer on 18 Nov 2026 under the owner's standing instruction to choose the best option, record it and continue (ADR-027). Each can be changed; a change is fixed in all three documents before the affected code.

- **D1. One assessment per session.** An assessment belongs to one finished session (`interview_sessions`): a real interview (with its interview and application) or a practice session (neither). It records the rubric version, the policy version and the workflow run it used. Re-running the analysis creates a new assessment and marks the older one `superseded`; while a person has confirmed or overridden anything, a re-run needs an explicit "Discard my review and re-run".
- **D2. Questions come from the transcript.** Code pairs each interviewer turn that ends a run of interviewer segments with the candidate segments that follow it (a question and its answer), up to 30 pairs, in order. A pair links to a plan item or an asked live suggestion when the normalised question text matches it (Jaccard ≥ 0.6), which supplies key points. Small talk is still evaluated and gets `not_applicable`. In person, the speaker labels from spec 06 (switch and corrections) decide who is who; a session whose segments are all `pending` can't be assessed (`ASSESSMENT_NO_SPEAKERS`).
  > **Later change (29 Nov 2026):** questions are grouped into exchanges by the `assessment.exchanges` agent, with this pairing as the fallback; see ADR-033.
- **D3. Expected answers.** Key points for the answer evaluator come, in order, from: a question-bank answer (`question_bank_answers`, matched to a question-bank KB document chunk by the same Jaccard rule), the linked plan item's key points (interviewer-edited or AI-drafted, spec 05), the linked live suggestion's key points, or none (rubric and requirements only). The verdict records which (`bank`, `plan`, `suggestion`, `rubric`).
- **D4. Batching.** The answer evaluator receives up to 6 question–answer pairs per call; competency assessors run one per competency; at most 4 agent calls run at once per assessment.
  > **Later change (29 Nov 2026):** one call rates all of the role's competencies (`assessment.competencies` v1); communication and languages keep their own calls; see ADR-035.
- **D5. Policy shape.** One workspace policy plus an optional policy per role. The workspace policy holds the coverage threshold (default 60 %), knock-out criteria, required languages and custom rules. A role policy may set weights per competency of the role's current rubric (default: the competency's `default_weight`), must-haves (default: the role's `must` requirements), and extra knock-outs, languages and rules; the effective policy is the role policy over the workspace policy. Every save writes a new immutable version row; scores and reports keep the version they used.
- **D6. Who edits policy.** Owners. Recruiters too when the owner turns on "Recruiters can edit assessment policy" (a workspace policy field only owners can change). Hiring managers and interviewers read the effective policy of roles they can see.
- **D7. Who reviews.** Assigned interviewers of the interview, recruiters and owners review: they see verdicts, proposed ratings, policy checks, the draft score and the draft report, and they confirm, change and approve. Hiring managers see approved reports and confirmed scores of interviews on roles assigned to them, never drafts or the draft score. Practice assessments are visible only to the person who practised.
  > **Later change (29 Nov 2026):** reports are no longer held back from hiring managers until approval, and the confirmed score is the AI's from the start; see D39 and ADR-030 in "Later changes" above.
- **D8. Required reason.** Changing a proposed rating, or marking it not assessed, needs a reason (FR-604). Overriding an answer verdict takes an optional note. "Accept all" works only after every rating has been opened at least once; opens are recorded (FR-611).
  > **Later change (29 Nov 2026):** ratings start confirmed at the AI's level, so "Accept all" has nothing left to do; the reason for a change is still required; see ADR-030.
- **D9. Which confirmed score shows.** Per application, candidate lists and comparison show the confirmed score of the most recent non-superseded assessment that has at least one confirmed rating, with its interview's date. Combining several rounds into one number is P1.
  > **Later change (29 Nov 2026):** every stored assessment has confirmed ratings from the start (the AI's), so this is the latest current assessment; see ADR-030.
- **D10. Languages.** Required languages use CEFR levels (A1–C2). A language becomes an extra "Language: <name>" competency, weight 1 unless the role policy sets one, assessed only against the stated level, from transcript content only.
- **D11. Knock-outs.** Knock-out criteria are plain-language statements. The policy agent drafts `met`, `not_met` or `unknown` with evidence; a person confirms. Only a confirmed `not_met` shows as a flag next to the score; it never changes the score and never hides, filters or moves a candidate.
- **D12. Report.** One structured report per assessment (sections fixed in design.md). Edits are stored next to the AI text, and the AI label stays until approval. Approving freezes that version; editing an approved report starts version n+1 as a draft. The critic runs once per draft with one repair; a draft that still fails is `needs_review` and shows the critic's issues.
- **D13. Practice review.** A practice session gets the same analysis on its synthetic persona and CV, labelled "Practice" and "Simulated candidate", with a draft score only. It is never confirmed into a candidate score, never in lists, comparison or fairness reports, and it is deleted with the practice session (spec 06 retention).
- **D14. Comparison.** On request from a role's candidate list, for 2–5 applications with confirmed scores. The summary is stored with a hash of its inputs and reused until a confirmed rating changes. Its schema has no recommendation, preference or ranking field.
- **D15. When the analysis starts.** When a session reaches `completed` (after the desktop upload or at practice end), the worker starts `assessment.analyse` for it if AI is available and the transcript has at least one candidate segment. Reviewers can start it by hand ("Run analysis") and re-run it (D1).
  > **Later change (29 Nov 2026):** with a recording, the worker first builds the final transcript from it (`transcript.final`), which then starts the analysis; see ADR-032.
- **D16. Report PDF.** An approved interview report downloads as a PDF in Chiro's design, following the hiring team's report template: title, candidate, job role and date; overview; assessment summary; strengths; areas of improvement; scoring criteria (each competency's confirmed level as a score out of 10, with a short comment); final verdict (the confirmed overall score out of 10 and a recommendation). Only approved reports export, with the review's access rules (hiring managers included). The in-app report shows the same document. _Asked for by the owner, 18 Nov 2026, with their own report as the template; structure decided by the implementer._
  > **Later change (29 Nov 2026):** reports also download before approval, marked "AI report · not reviewed yet"; see D39.
- **D17. The AI writes the whole report.** The report writer also writes the overview and the final verdict: the level the evidence supports, judged against the role's own level (mostly Meets or Exceeds: the role's level; mostly Partially meets: the level below; mostly Below: not yet at the role's level; too little coverage: insufficient evidence) and what to strengthen. It never says hire or reject and never ranks or compares candidates; the critic flags that, and every sentence goes through the safety filter. Nobody edits the report text in the app: the interviewer confirms the ratings and approves. This replaces D12's report editing in the UI (the edit route stays for the API). _Decided by the owner, 18 Nov 2026 ("The AI should write the PDF, no interviewer edit"); the level rule decided by the implementer. Note: an AI-written recommendation is a higher-risk use under hiring rules such as the EU AI Act and NYC Local Law 144; the human approval step stays._
- **D18. A must-have is met only by what the candidate showed in the interview.** The policy check marks a must-have or knock-out `met` only with the candidate's own words in the transcript; a CV line alone keeps its quote but stays `unknown`, and the review says "In the CV only; not shown in the interview". `not_met` can still come from the CV (a flag for review, never a rejection). Code enforces it after the quotes are located (`policyResult`), whatever the model answers; prompt `assessment.policy` v2 says the same. _Decided by the implementer, 19 Nov 2026, after the spec 03 exit gate on OpenAI marked SQL and Python met from a CV skill list the interview never touched; the owner asked for the open decisions to be made. Why: the review and the score are about the interview; a CV claim is what the interview is for checking._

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
   > **Later change (29 Nov 2026):** one call rates all competencies (communication and languages separately), with the same per-competency output and evidence rules; see ADR-035.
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
   > **Later change (29 Nov 2026):** the AI's levels are stored as confirmed, so the confirmed score equals the draft until a person changes a rating (6.1 and 6.4 no longer need a person first). Only the confirmed score is shown outside the review, as before; see ADR-030.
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
   > **Later change (29 Nov 2026):** an unapproved report is visible and downloadable, marked "AI report · not reviewed yet"; approval is optional and still freezes the version; see D39.

### Requirement 8: Comparison agent

**User story:** As a hiring manager, I want a summary of how candidates differ, without the tool choosing for me.

#### Acceptance criteria

1. The comparison agent SHALL summarise differences per competency across selected candidates, with evidence links and missing evidence shown.
2. It SHALL NOT name a preferred candidate or recommend hire/reject; the fairness guard SHALL block such output.

### Requirement 9: Candidate notice and consent

**User story:** As a company, I want informing candidates to be effortless and provable.

_Satisfied by spec 06 (notice versions, capture settings with the consent mode, the desktop consent gate and `interview_consents`). Spec 03 only verifies it (task 3) and shows the consent on the report._

#### Acceptance criteria

1. Workspaces SHALL have an editable notice for interview invitations and a short start-of-interview script, with defaults.
2. Workspaces SHALL choose a consent mode: `notice_only` or `explicit_agreement`.
3. The desktop app SHALL block capture until the interviewer confirms; the system SHALL record who, when, notice version and consent mode.

### Requirement 10: Isolation, audit and testing

#### Acceptance criteria

1. All new tables SHALL be tenant-owned with RLS and covered by the tenant-isolation suite.
2. Audit events SHALL be written for verdict overrides, rating confirmations/changes, score confirmation, policy changes, notice confirmations and report approvals.
3. Unit tests SHALL cover the score formula (weights, exclusions, coverage threshold, rounding, knock-out flags); workflow tests SHALL run on the fake provider; evals SHALL include fairness cases (accented/non-native transcripts must not lower communication ratings when content is equivalent).

### Requirement 11: Analysis start, progress and failure

**User story:** As an interviewer, I want the review ready soon after the interview, and to know when it isn't.

#### Acceptance criteria

1. WHEN a session completes THEN the analysis SHALL start automatically per D15; reviewers SHALL be able to start or re-run it by hand (D1).
2. The interview page and the review page SHALL show the analysis state: `queued`, `running`, `needs_review` (ready for the interviewer), `approved`, `failed` (with a safe reason and "Try again").
3. A failed assessor SHALL degrade to "Not assessed: analysis failed" without failing the run (Req 4.5); a run that can't load its inputs or spends its budget SHALL fail with a code and leave earlier assessments untouched.
4. The run SHALL use one budget (default $0.60 per assessment, workspace-configurable) and record `llm_usage` with its run ID.

### Requirement 12: Practice review

1. A finished practice session SHALL get the analysis of D13, visible only to the person who practised, labelled "Practice" everywhere, with no confirmed score.

### Requirement 13: Evidence and quotes

1. Every quote SHALL be validated in code against the stored transcript segments or CV facts; an output item with no valid evidence SHALL be dropped and counted, never shown.
2. Each quote SHALL link to its place in the transcript on the interview page (and to the audio when the recording is retained), FR-703.
3. The report's "Points to clarify" SHALL include the session's live clashes (spec 06) and the contradicted CV checks, each with both quotes and times, neutrally worded (FR-612).

### Requirement 14: Visibility

1. Drafts, the draft score and unapproved reports SHALL be visible only to reviewers (D7); hiring managers SHALL see approved reports and confirmed scores only, on roles assigned to them.
   > **Later change (29 Nov 2026):** hiring managers also see unapproved AI reports in the Reports list (D39), and the confirmed score is the AI's until changed (ADR-030). They still never see the draft score, proposals or critic output, and only on roles assigned to them.
2. The scoring code and every agent SHALL receive no demographic data (Req 6.7); agent inputs SHALL contain no candidate name (the candidate is "the candidate").
