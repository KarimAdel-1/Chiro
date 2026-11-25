---
inclusion: always
---

# Product

Full spec: #[[file:docs/product/spec.md]] · Agents and the candidate score: #[[file:docs/product/agents.md]]

**Kiviro** is a multi-tenant SaaS for recruitment agencies, HR teams, hiring managers and interviewers. It is a **tool that makes hiring efficient and consistent; the interviewer and hiring team make every decision.** It:

1. Manages candidates, CVs, applications and pipeline stages.
2. Prepares interviews by comparing the CV with the job requirements (gaps, claims to verify, suggested questions).
3. Runs the interview through a **desktop app** (in person or any video call, no bot): briefs the interviewer, records (after the candidate is told), shows a real-time transcript, coverage and recommended next questions (each with a cited reason), then syncs the recording and session details to the web dashboard.
4. Assesses with specialised **agents**: answer evaluator (correct / partially / incorrect per question), CV consistency checker, competency assessors, communication & language assessor (content only), company policy agent, report writer, critic, fairness guard, comparison agent.
5. Gives each candidate an explainable **0–100 score** computed from confirmed ratings and the company's weights, with breakdown and coverage.
6. Drafts post-interview reports that a human approves, and supports selection with a comparison grid; humans record the decision.

## Rules every feature must follow

- AI suggests; humans decide. AI never changes a pipeline stage, rejects, shortlists, hires, or names a preferred candidate.
- Every AI output (suggestion, verdict, rating, report claim, plan item, policy check) cites at least one real source, or says "insufficient evidence" / "not assessed".
- "Not assessed" is never treated as zero or a low rating.
- Only human-confirmed ratings feed the confirmed score, reports and comparison.
- The score is deterministic code, always shown with its breakdown and coverage.
- Company policy (weights, must-haves, knock-outs, languages, custom rules) is configurable per workspace and role, and versioned.
- Suggested questions must be job-related, neutral, and never touch protected topics.
- The live copilot is visible to the interviewer only.
- Prefer one complete, polished vertical slice over many partial features.

## Screens

Navigation: Dashboard · Roles · Candidates · Interviews · Reports · Settings. The dashboard is a role-aware to-do list (upcoming interviews, items needing action, pipeline snapshots, usage), never an AI "top candidates" widget. Full page map: spec §16.

## Primary users

Recruiter/HR, interviewer, hiring manager, workspace owner. Agency client viewers come later (P1).
