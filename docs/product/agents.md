# AI Agents and the Candidate Score

**Status:** accepted 10 November 2026 (ADR-019, ADR-020). Part of the product spec (`spec.md` §6–§7).

**Principle:** Kiviro is a tool that helps a hiring team work faster and more consistently. **The interviewer and hiring team make every decision.** Agents prepare, observe, draft and check; they never decide, reject, shortlist, hire or move a candidate.

---

## 1. Agent catalogue

All agents run through the AI engine (`packages/ai`): versioned prompts, model tiers, budgets, tracing, the fairness guard and evidence validation. Every output is structured (Zod) and cites its sources (CV fact, transcript segment, requirement, competency, company policy rule) or says "insufficient evidence".

| Agent                                 | When it runs                                              | Input                                                                                                                                     | Output                                                                                                                                                                                                               | Human checkpoint                                                |
| ------------------------------------- | --------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------- |
| **CV parser**                         | CV upload                                                 | CV file                                                                                                                                   | Structured profile; every fact linked to its place in the CV                                                                                                                                                         | Recruiter reviews and corrects                                  |
| **Interview planner**                 | Interview scheduled                                       | Profile, role requirements, rubric, company policy, previous rounds                                                                       | Briefing (coverage per requirement, claims to verify, gaps) and a question plan                                                                                                                                      | Interviewer edits the plan                                      |
| **Live copilot**                      | During the interview                                      | Plan, rubric, CV profile, live transcript, coverage                                                                                       | Next-question suggestions (follow-up, verify claim, cover gap, planned) and coverage updates                                                                                                                         | Interviewer chooses what to ask                                 |
| **Answer evaluator**                  | After the interview (preview live, P1)                    | Each question and the candidate's answer; the question bank's expected answer or key points when the company provides one; rubric         | Per question: `correct` · `partially_correct` · `incorrect` · `unclear` · `not_applicable` (behavioural questions), with the quote, what was right or missing, and confidence                                        | Interviewer accepts or overrides each verdict                   |
| **CV consistency checker**            | After the interview                                       | CV profile and transcript                                                                                                                 | Per CV claim: `supported` · `contradicted` · `not_discussed`, with both quotes, neutrally worded                                                                                                                     | Interviewer reviews                                             |
| **Competency assessors**              | After the interview (one per competency, in parallel)     | Rubric anchors, transcript, answer evaluations, CV evidence                                                                               | Proposed level, rationale, supporting and contradicting quotes, limitations                                                                                                                                          | Interviewer confirms or changes each rating                     |
| **Communication & language assessor** | After the interview                                       | Transcript (text only), role's communication and language requirements                                                                    | Communication: clarity, structure, relevance, explaining complex ideas, listening (answers the question asked). Language proficiency: **only if the role requires it**, against the stated level. Quotes as evidence | Interviewer confirms or changes                                 |
| **Company policy agent**              | Before assessment and before scoring                      | Company and role policy (weights, must-haves, knock-out criteria, required certifications or languages, custom rules)                     | Policy checks per candidate: `met` · `not_met` · `unknown`, with evidence                                                                                                                                            | Recruiter reviews flags                                         |
| **Report writer**                     | After ratings are proposed                                | Answers, evaluations, CV consistency, competency ratings, communication and language, skills, job fit, policy checks, the score breakdown | Structured report: summary, strengths, concerns, job fit, answer review, CV consistency, open questions for the next round                                                                                           | Interviewer edits and approves                                  |
| **Critic**                            | Before any report or rating reaches a person              | Draft outputs plus their evidence                                                                                                         | Pass, or issues: unsupported claims, quotes that don't match, policy violations, biased wording                                                                                                                      | Automatic; failures go back for one repair, then "needs review" |
| **Fairness guard**                    | On every suggestion, rating rationale and report sentence | Generated text                                                                                                                            | Allow or block (protected topics, non-job-related content, biased wording, prompt-injection echoes). **Fails closed.**                                                                                               | Automatic                                                       |
| **Comparison agent**                  | On request, per role                                      | Confirmed ratings, scores, evidence for several candidates                                                                                | Side-by-side summary of differences and gaps per competency. **Never picks a winner.**                                                                                                                               | Hiring team decides                                             |
| **Interviewer coach** (P1)            | After the interview                                       | Transcript, plan, coverage                                                                                                                | Talk-time ratio, leading or closed questions, competencies missed, follow-ups not asked                                                                                                                              | Private to the interviewer                                      |

**Added 15 Nov 2026:**

| Agent                   | When it runs                                           | Input                                                                       | Output                                                                 | Notes                                                                                     |
| ----------------------- | ------------------------------------------------------ | --------------------------------------------------------------------------- | ---------------------------------------------------------------------- | ----------------------------------------------------------------------------------------- |
| **Answer guide**        | With the interview plan, and with each live suggestion | Question, requirements, rubric anchors, question-bank expected answer       | "What a good answer includes": 3–4 key points, each with a source      | Part of the planner and live copilot outputs (FR-407, FR-522)                             |
| **Term explainer**      | When the interviewer taps a term                       | The term and the role (no candidate data)                                   | One plain-language line                                                | Interviewer-only; cached per term and role; never an assessment input (FR-523)            |
| **Claim tracker**       | During the interview, after each candidate turn        | The candidate's turn, earlier claims, CV facts                              | New factual claims; clashes with earlier claims or the CV, both quotes | Part of the live copilot; neutral wording; facts only, never opinions or honesty (FR-521) |
| **Simulated candidate** | Practice interviews only                               | Fictional persona, synthetic CV, chosen weak spots, the conversation so far | The candidate's spoken answer                                          | Never used with real candidates or real CVs; labelled everywhere (M17, ADR-025)           |

**Not agents (plain code):** the candidate score, coverage arithmetic, quote and ID validation, permission checks.

---

## 2. Communication and language: what we assess, and what we never do

**Assessed (from what the candidate says, using the transcript):**

- Clarity and structure of answers; answering the question that was asked.
- Explaining complex topics simply; giving concrete examples.
- Language proficiency, **only when the role requires a language** (e.g. "professional English for a customer-facing role"), measured against that stated level.

**Never assessed (unreliable and discriminatory; emotion recognition at work is banned in the EU):**

- Accent, voice tone, pitch, speaking speed, pauses, filler words, "confidence".
- Emotion, personality, honesty, enthusiasm, engagement, "culture fit".
- Anything from video or images of the candidate.
- Non-native grammar or fluency, unless the role's stated language requirement makes it job-relevant.

---

## 3. The candidate score (0–100)

A single number that summarises how well a candidate meets **this company's** requirements for **this role**, always shown with its breakdown and confidence. It is a summary to help the hiring team, not a decision.

### Formula (deterministic code, not an AI guess)

1. Each competency in the role's rubric has a **weight** set by the company (default: equal). Communication, language (if required), technical skills and job fit are competencies like any other.
2. Each **confirmed** rating maps to points: Below = 25 · Partially meets = 50 · Meets = 75 · Exceeds = 100. _Not assessed_ is **excluded**, never counted as zero.
3. **Score** = Σ(weight × points) ÷ Σ(weights of assessed competencies), rounded to a whole number.
4. **Coverage** = Σ(weights of assessed competencies) ÷ Σ(all weights). If coverage is below the company threshold (default 60%), the score is shown as **"Insufficient evidence"** instead of a number.
5. **Knock-out criteria** (company policy, e.g. a required certification or a must-have) that a person has confirmed as not met are shown as a **flag** beside the score. They never change it silently and never reject anyone automatically.

### States

- **Draft score:** computed from AI-proposed ratings; visible only to the interviewer while reviewing.
- **Confirmed score:** computed only from human-confirmed ratings; the only score used in reports, candidate lists and comparison.

### Display rules

- Always with its breakdown (per competency, with points and weight) and coverage: e.g. _"78 · 4 of 6 competencies · System design 90, Ownership 75, Testing 50, Communication 85"_. Each item links to its evidence.
- Users may sort candidate lists by the confirmed score. The product never auto-shortlists, auto-rejects or highlights an AI-chosen "top candidate".
- The score formula, weights and threshold in force are stored with every score (versioned), so a score can be explained later.

### Fairness monitoring (P1)

Owners can see score distributions by stage and role, and run an adverse-impact report when they choose to collect demographic data separately (supports bias audits such as NYC Local Law 144). The scoring code never sees demographic data.

---

## 4. Company policy

Each workspace (and each role) can configure:

- competency weights and the coverage threshold;
- must-have requirements and knock-out criteria;
- required languages and levels;
- custom assessment rules in plain language (e.g. "Ask about on-call experience for SRE roles"), applied by the planner, copilot and report writer and checked by the critic;
- question-bank answers or key points used by the answer evaluator;
- the candidate notice wording and consent mode (see the product spec §10).

Policies are versioned; every report and score records the policy version used.
