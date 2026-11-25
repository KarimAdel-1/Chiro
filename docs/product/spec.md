# Kiviro — Product & Engineering Spec (v2)

Status: Working spec, supersedes v1 (`archive/spec-v1.docx`) where they conflict
Date: 9 November 2026 · updated 10 November 2026 (v2.1: assessment agents, candidate score, company policy, candidate notice)
Context: Kiroween 2026 hackathon entry (Frankenstein category)
Product name: Kiviro (decided 11 Nov 2026)

> **What changed from v1:** v1 was a _post-interview_ recording analyzer and explicitly excluded live co-piloting and candidate rating. v2 makes the product an end-to-end hiring assistant for recruitment agencies: candidate management, CV analysis, a **desktop interview app** that briefs the interviewer, records the interview, recommends questions live and syncs everything to the web dashboard, evidence-backed **ratings**, reports, and candidate comparison to support the selection decision. v1's principles still apply: evidence first, humans decide, no protected-trait inference, strict tenant isolation.
>
> **v2.1 (10 Nov 2026):** the AI is a set of specialised **agents** (planner, live copilot, answer evaluator, CV consistency checker, competency assessors, communication & language assessor, company policy agent, report writer, critic, fairness guard, comparison agent), and each candidate gets an explainable **0–100 score** computed from confirmed ratings and the company's weights. Full catalogue and formula: [agents.md](agents.md).

---

## 1. Summary

A multi-tenant SaaS that helps recruitment agencies, HR teams and interviewers **run better interviews and make better-supported hiring decisions**.

1. **Manage candidates:** profiles, CVs, applications to roles, pipeline stages.
2. **Prepare:** parse the CV, compare it with the job requirements, and generate an interview plan (gaps, claims to verify, opening questions).
3. **Assist live:** listen to the interview (in person or video call), transcribe in real time, track which requirements are covered, and **recommend the next questions**, each with a cited reason (CV line, transcript moment, requirement).
4. **Assess:** specialised agents review the interview: which answers were correct, partially correct or wrong; whether answers support the CV's claims; a proposed rubric level per competency (including communication, and language when the role requires it); and the company's policy checks. A human confirms or changes everything.
5. **Score and report:** a 0–100 candidate score computed from confirmed ratings and the company's weights, always with its breakdown and coverage; and an evidence-backed report (answers, CV, skills, communication, job fit, policy) the interviewer edits and approves.
6. **Select:** compare candidates for a role on human-confirmed ratings and evidence; humans move candidates through the pipeline and record the decision.

**Product promise:** _"Ask the right questions, capture the evidence, choose with confidence. You stay in charge."_

**Positioning:** a tool that makes hiring efficient and consistent. **The interviewer and hiring team make every decision.**

### Non-negotiables

- AI **suggests**; humans **decide**. AI never changes a pipeline stage, rejects, shortlists or hires. The candidate score is a summary to help people, never an automatic filter.
- Every suggestion, rating and report claim cites its source, or says "insufficient evidence".
- No inference of protected or irrelevant traits: age, gender, race, ethnicity, religion, disability, health, pregnancy/family status, nationality, sexual orientation, accent, appearance, emotion, personality, "culture fit".
- Communication is assessed from **what** the candidate says (clarity, structure, relevance), never from **how they sound** (accent, tone, pitch, pace, pauses). Language proficiency is assessed only when the role requires that language.
- Suggested questions must be job-related. Questions touching protected topics are blocked.
- The candidate is told, before capture, that the interview is recorded, transcribed and AI-assisted, and that people make all decisions. The product supplies the wording and logs the confirmation (§10).

---

## 2. Users and roles

| Role               | Can do                                                                                                     |
| ------------------ | ---------------------------------------------------------------------------------------------------------- |
| Workspace owner    | Billing, members, retention, providers, all data                                                           |
| Recruiter / HR     | Roles, rubrics, candidates, pipeline, interviews, reports, comparison, decisions                           |
| Hiring manager     | View assigned roles' candidates, approved reports, comparison; add feedback; record decisions if permitted |
| Interviewer        | Run assigned interviews with the live copilot; edit transcript; propose/confirm ratings; draft reports     |
| Client viewer (P1) | Agency client; read-only access to explicitly shared candidates/reports                                    |
| Platform admin     | SaaS operations; no routine access to customer content                                                     |

The candidate is not an app user in the MVP, but has consent, access and deletion rights.

Authorization: every record has a `workspace_id`; deny by default; check membership and role on the server for every request; interviewers see only assigned interviews; agency clients see only their own data (P1).

---

## 3. Modules

| #   | Module                                                                                           | MVP? |
| --- | ------------------------------------------------------------------------------------------------ | ---- |
| M1  | Workspaces, members, RBAC                                                                        | P0   |
| M2  | Job roles, requirements, versioned rubrics                                                       | P0   |
| M3  | Candidates, CVs, applications, pipeline                                                          | P0   |
| M4  | Interview prep (CV ↔ requirements analysis, interview plan)                                      | P0   |
| M5  | Desktop interview app: briefing, capture, recording, live copilot, session sync to the dashboard | P0   |
| M6  | Ratings (AI-proposed, human-confirmed)                                                           | P0   |
| M7  | Post-interview reports                                                                           | P0   |
| M8  | Comparison and selection support                                                                 | P0   |
| M9  | Privacy, candidate notice and consent, audit, retention                                          | P0   |
| M15 | Company hiring policy: competency weights, must-haves, knock-outs, languages, custom rules       | P0   |
| M16 | Assessment agents: answer evaluation, CV consistency, communication & language, candidate score  | P0   |
| M17 | Practice interviews with a simulated candidate (voice), also the judges' demo                    | P0   |
| M10 | Manual upload of recordings made outside the app (v1 batch flow)                                 | P1   |
| M13 | Browser-capture fallback for users who can't install the desktop app                             | P1   |
| M14 | macOS desktop build                                                                              | P1   |
| M11 | Agency client orgs, client sharing, branded exports                                              | P1   |
| M12 | Calendar/ATS/meeting-bot integrations                                                            | P2   |

---

## 4. Core journeys

### A — Set up a role

1. Recruiter creates a role: title, seniority, job description, must-have and nice-to-have requirements.
2. The AI drafts a competency rubric from the job description; the recruiter edits it. Each competency gets a description, observable indicators and behavioral anchors per level (see §7).
3. The rubric version is frozen on first use; edits create a new version.

### B — Add a candidate

1. Recruiter creates a candidate and uploads a CV (PDF/DOCX).
2. The system parses the CV into a structured profile (experience, skills, projects, education, claims) and keeps a link from every extracted fact to its source span in the CV.
3. Recruiter reviews/corrects the parsed profile and attaches the candidate to a role (an application).
4. Recruiter moves the application through pipeline stages manually.

### C — Prepare an interview

1. Recruiter/interviewer schedules an interview for an application and selects the round type (screening, technical, etc.).
2. The system generates an **interview plan**:
   - **Requirement coverage from the CV:** strong / partial / no evidence, per requirement.
   - **Claims to verify:** specific CV statements worth probing (e.g. "Led migration to Kubernetes, 2023").
   - **Gaps:** requirements the CV doesn't address.
   - **Suggested question set:** ordered, each with a reason and source.
   - **Previous rounds:** what earlier interviews already covered, and open follow-ups.
3. The interviewer edits, pins or removes planned questions.

### D — Run the interview in the desktop app

The **desktop app** is the interviewer's primary tool during the interview. The **web app** is where everything is managed and reviewed.

1. The interviewer opens the desktop app (signed in with the same account) and sees their interviews for today. They pick one.
2. **Briefing** (interviewer-only): candidate summary from the parsed CV, role and must-have requirements, the interview plan, follow-ups from earlier rounds.
3. **Capture mode + audio check:**
   - **Video call:** system audio = the remote side (candidate), microphone = the interviewer. Works with any meeting app, including native Zoom, Teams and Meet clients. No bot joins the call.
   - **In person:** microphone only; diarization separates speakers; one click confirms who the candidate is.
4. **Consent gate:** the interviewer confirms the candidate was told about the recording and AI assistance. A read-aloud script is shown. Capture can't start without it; who confirmed and when is recorded.
5. **Start:** the app records the interview locally and streams audio for live transcription (directly to the speech-to-text provider with a short-lived token; transcript segments go to our realtime service). The dashboard shows the interview as _In progress_.
6. **Live window:**
   - **Live transcript** with speaker labels.
   - **Coverage panel:** each requirement/competency is marked _not covered / touched / covered_.
   - **Suggestions panel:** 3–5 suggested next questions after each candidate answer, each with its type and a "why" with clickable sources.
   - Actions: **Asked**, **Dismiss**, **Pin**, quick note, flag moment, **Pause recording**.
   - A compact always-on-top mode beside the meeting; the window is excluded from screen sharing where the OS supports it.
7. **End:** the interviewer clicks End (the app also asks if it detects a long silence). The app uploads the recording and the **session record** (actual start/end, duration, pauses, questions asked, coverage, flags, notes). The dashboard moves the interview to _Syncing_ → _Completed_ and post-interview analysis starts.
8. **Network problems:** the app keeps recording locally, shows that live suggestions are paused, and syncs automatically when the connection returns.

The copilot is shown only to the interviewer; it never speaks to or messages the candidate.

### E — Rate and report

1. After the session, the worker re-transcribes the uploaded recording with a more accurate batch model (the live transcript is the fallback), then drafts:
   - an **answer review**: each question with the candidate's answer marked _correct / partially correct / incorrect / unclear_ (or _not applicable_ for behavioural questions), with what was right or missing;
   - a per-competency **proposed rating** (rubric level) with supporting and contradictory quotes and timestamps, including communication (from the content of answers) and language proficiency when the role requires it;
   - CV consistency results: _supported / contradicted / not discussed_;
   - **company policy checks** (must-haves, knock-out criteria, required languages): _met / not met / unknown_;
   - a **draft score** (0–100) with its breakdown and coverage;
   - a report: summary, strengths, concerns, job fit, open questions for the next round.
     All drafts pass the critic and fairness guard before the interviewer sees them.
2. The interviewer reviews each answer verdict and each rating: **accept**, **change** (with a reason) or **mark not assessed**. The confirmed score updates as ratings are confirmed.
3. The interviewer edits and **approves** the report. Approved reports are immutable; changes create a new version.

### F — Compare and select

1. Recruiter/hiring manager opens a role and sees a **comparison grid**: candidates × competencies, with human-confirmed ratings, coverage, and evidence links.
2. The **candidate score (0–100)**, computed **only from human-confirmed ratings** and the company's weights, always shown with its breakdown and coverage ("78 · scored on 5 of 7 competencies"); below the coverage threshold it shows "Insufficient evidence". "Not assessed" is never counted as zero. Knock-out criteria appear as flags.
3. Warnings when rubric versions or interview rounds differ.
4. Users sort/filter, then **manually** move candidates to the next stage and record the decision and its rationale. AI analysis and human decisions are visually distinct.

---

## 5. Functional requirements

Priority: P0 = MVP, P1 = after MVP, P2 = future.

### M1 Workspaces & RBAC

- FR-101 P0 Sign up / sign in via a managed auth provider.
- FR-102 P0 Create workspace; invite/remove members; assign roles.
- FR-103 P0 Server-side RBAC on every endpoint; workspace scoping on every query.
- FR-104 P1 Client organizations under an agency workspace; client viewer role.
- FR-105 P1 SSO.

### M2 Roles & rubrics

- FR-201 P0 Create/edit job roles with job description and requirements (must-have / nice-to-have).
- FR-202 P0 AI-drafted rubric from the job description, fully editable before use.
- FR-203 P0 Competencies with indicators and behavioral anchors per level.
- FR-204 P0 Rubric versions are immutable once used; interviews reference a specific version.
- FR-205 P1 Rubric templates for common roles; import/export.

### M3 Candidates & pipeline

- FR-301 P0 Candidate profile with only the fields the workflow needs (name, contact, links, CV); no demographic fields.
- FR-302 P0 CV upload (PDF, DOCX), validated and stored privately.
- FR-303 P0 CV parsing into a structured profile; each fact links to its source span; user can correct it.
- FR-304 P0 Applications link candidates to roles; one candidate can apply to several roles.
- FR-305 P0 Configurable pipeline stages per workspace (default: Sourced → Screening → Interviewing → Offer → Hired / Not selected / Withdrawn). Stage changes are human-only and audited.
- FR-306 P0 Candidate timeline: interviews, reports, ratings, stage changes, notes.
- FR-307 P1 Candidate search and filters; duplicate detection.
- FR-308 P1 Bulk CV import.
- FR-309 P0 CV reading never silently fails: a PDF without usable text (scanned or photographed, or text that comes out garbled) is read with an OCR fallback through the AI gateway (a vision-capable model, budget-capped; ADR-024). Facts from OCR text keep their source spans like any other. Only if OCR also fails does the CV show "Couldn't read the file", with the reason.

### M4 Interview prep

- FR-401 P0 Schedule interviews per application with round type and assigned interviewer(s).
- FR-402 P0 Generate an interview plan: CV-vs-requirement coverage, claims to verify, gaps, suggested questions, carry-over from previous rounds.
- FR-403 P0 Every plan item cites its source (CV span, requirement, previous report).
- FR-404 P0 Interviewer can edit, reorder, pin and delete planned questions.
- FR-405 P1 Question bank per workspace/role.
- FR-406 P0 The interviewer chooses how many questions the plan proposes (default 8, range 3–20) and the mix (e.g. technical / behavioural share), and can ask for more without losing pinned or edited questions.
- FR-407 P0 Every planned question carries "What a good answer includes": 3–4 key points from the requirements, rubric anchors and the question bank's expected answer when there is one, so an interviewer can follow an answer without knowing the technology. Key points cite their source like any plan item.

### M5 Desktop interview app

_App & briefing_

- FR-501 P0 Desktop app (Electron; Windows first, macOS P1) signs in with the same account through the browser and lists the interviewer's assigned interviews.
- FR-502 P0 Briefing view: candidate summary from the parsed CV, requirements, interview plan, follow-ups from earlier rounds. Interviewer-only.

_Capture & recording_

- FR-503 P0 Two capture modes: video call (system audio + mic as separate channels, any meeting app) and in person (mic + diarization). Audio check before start.
- FR-504 P0 Consent gate before capture; notice text and read-aloud script configurable per workspace; records who confirmed and when.
- FR-505 P0 Records the full interview locally (one track per channel) and uploads it to private storage with resumable, chunked upload during and after the session. The local copy is encrypted and deleted once the server confirms the upload (checksum).
- FR-506 P0 Pause/resume: paused periods are neither recorded nor transcribed and are marked in the timeline.
- FR-507 P0 Keeps recording through network drops; buffers and syncs when the connection returns; warns the interviewer if capture itself stops.

_Live copilot_

- FR-508 P0 Real-time transcript with speaker labels; interviewer can fix speaker assignment.
- FR-509 P0 Live coverage tracking per requirement/competency (not covered / touched / covered).
- FR-510 P0 Suggestions refresh after each candidate turn, within the latency target (§6.4).
- FR-511 P0 Suggestion types: follow-up (probe a shallow/vague answer), verify-claim (CV statement), cover-gap (uncovered requirement), consistency (answer vs CV mismatch, phrased neutrally), planned (from the prep plan).
- FR-512 P0 Every suggestion has a one-line "why" and at least one source reference.
- FR-513 P0 Safety filter: suggestions about protected topics are blocked and never shown.
- FR-514 P0 Interviewer actions: asked / dismiss / pin / quick note / flag moment; stored with timestamps.
- FR-515 P0 Compact always-on-top layout; window excluded from screen capture where the OS supports it, with a warning where it doesn't.

_Sync to the dashboard_

- FR-516 P0 Sends a **session record** to the platform: scheduled vs actual start/end, duration, capture mode, participants, consent confirmation, pauses, reconnects, audio-quality warnings, questions asked, final coverage, flags and notes, app version.
- FR-517 P0 Dashboard shows live interview status: _Scheduled → In progress → Syncing → Completed_ (or _Failed_ with a reason).
- FR-518 P0 Uploaded recording plays in the web app, synced with the transcript; clicking a quote seeks to that moment.

_Later_

- FR-519 P1 macOS build; browser-capture fallback; auto-update and signed installers; IT-friendly deployment packages.
- FR-520 P1 Multiple interviewers in one session; elapsed time and time-budget hints per section.

_Interviewer support (added 15 Nov 2026)_

- FR-521 P0 Contradictions within the interview: the copilot keeps a running list of the candidate's factual claims (employers, dates and durations, roles, team sizes, technologies, project scope) and compares each new claim with earlier ones and with the CV. A clash shows a neutral clarification suggestion with both quotes and both timestamps. Wording is "to clarify" / "doesn't match", never "inconsistent", "lie" or anything about honesty; opinions and feelings are not claims.
- FR-522 P0 Suggested questions carry "What a good answer includes" (3–4 key points), like planned questions (FR-407).
- FR-523 P0 Term explanations: the interviewer can tap a technical term in a question, a key point or the transcript and get a one-line plain explanation. Interviewer-only, never stored with the candidate's record, never an input to assessment.
- FR-524 P0 The interviewer can tick or untick a coverage item by hand; manual changes are stored separately from the AI's and win. Must-haves are listed first, with a quiet "not covered yet" reminder after about two-thirds of the planned time.

### M6 Ratings

- FR-601 P0 Rating scale is rubric-defined behavioral levels (default: Not assessed, Below, Partially meets, Meets, Exceeds).
- FR-602 P0 AI proposes a level per competency with rationale, supporting/contradictory quotes, timestamps, and limitations.
- FR-603 P0 If evidence is insufficient, the proposal is "Not assessed", never a low level.
- FR-604 P0 A human accepts, changes (reason required), or marks not assessed. Only confirmed ratings count anywhere downstream.
- FR-605 P0 Proposed vs confirmed values are both stored; changes are audited.
- FR-606 P1 Calibration view: the interviewer's ratings vs rubric anchors (no cross-candidate profiling).
- FR-607 P0 Answer evaluator: per question, a verdict (correct / partially correct / incorrect / unclear / not applicable) with the answer quote, what was right or missing, and confidence; uses the question bank's expected answer or key points when present. The interviewer can override each verdict.
- FR-608 P0 Communication assessment uses transcript content only (clarity, structure, relevance, explaining complex ideas, answering the question asked). Accent, tone, pitch, pace, pauses and fluency are never inputs.
- FR-609 P0 Language proficiency is assessed only when the role defines a required language and level, and only against that level.
- FR-610 P0 CV consistency check: per CV claim, supported / contradicted / not discussed, with both quotes, neutrally worded.
- FR-611 P0 Confirming proposed ratings: each proposed rating shows its supporting and contradictory quotes and the rubric anchor it matched. "Accept all" is allowed only after the interviewer has opened every rating at least once; the system records which ratings were opened. This keeps the human check real without making the interviewer judge from scratch (ADR-026).
- FR-612 P0 The report has a "Points to clarify" section: contradictions within the interview (FR-521) and against the CV, each with both quotes and timestamps, neutrally worded, for the next round.

### M7 Reports

- FR-701 P0 Auto-drafted report after each interview: summary, ratings, CV-claim verification, strengths, concerns, follow-ups for the next round, transcript limitations.
- FR-702 P0 Editable; draft until approved; approved versions immutable.
- FR-703 P0 Click any quote to see it in the transcript (and replay audio if retained).
- FR-704 P0 AI-generated content is labeled until approved.
- FR-705 P1 PDF export; expiring share links to clients; branded templates.
- FR-706 P0 The report combines: answer review, CV consistency, competency ratings (incl. communication and, if required, language), skills, job fit against the requirements, company policy checks and the score breakdown. Every claim cites its evidence; the critic blocks unsupported claims.

### M8 Comparison & selection

- FR-801 P0 Per-role comparison grid on confirmed ratings, with coverage and evidence links.
- FR-802 P0 Candidate score 0–100 per [agents.md §3](agents.md): deterministic code over confirmed ratings and the company's weights; shown with breakdown and coverage; "Insufficient evidence" below the coverage threshold; formula, weights and policy version stored with each score.
- FR-803 P0 Warnings for differing rubric versions/rounds.
- FR-804 P0 Human decision record per application: decision, rationale, decided by, date.
- FR-805 P0 No AI hire/reject recommendation, no auto-ranking that triggers actions. Users may sort by the confirmed score; nothing is shortlisted, rejected or highlighted as "top" automatically.
- FR-807 P0 Comparison agent summarises differences per competency across candidates, with evidence; it never names a preferred candidate.
- FR-808 P1 Fairness monitoring: score distributions by stage/role and an optional adverse-impact report (demographics collected separately, never seen by scoring).
- FR-806 P1 Hiring manager feedback collection.

### M9 Privacy & audit

- FR-901 P0 Audit events: CV upload, interview start/stop, transcript edits, rating changes, report approval, stage changes, exports, deletions, access to recordings.
- FR-902 P0 Retention settings per workspace: recordings (kept N days; recording can be turned off so only the transcript is kept), transcripts, CVs, reports.
- FR-903 P0 Candidate data export and deletion, propagated to all derived data.
- FR-904 P0 Customer data never used for training.
- FR-905 P0 Notice that the customer is responsible for lawful recording and processing.
- FR-906 P0 Candidate notice kit: editable notice text for interview invitations and a short script for the start of the interview, per workspace; consent mode per workspace (notice only, or explicit agreement) chosen for its jurisdictions.
- FR-907 P0 The desktop app's consent step records who confirmed, when, which notice version, and the consent mode. Capture cannot start without it.

### M10 Recorded upload (P1)

- FR-1001 P1 Upload a recording after the fact; same transcript → rating → report pipeline (v1 flow).

### M15 Company hiring policy

- FR-1501 P0 Per workspace with per-role overrides: competency weights, coverage threshold (default 60%), must-haves, knock-out criteria, required languages and levels.
- FR-1502 P0 Custom assessment rules in plain language, applied by the planner, copilot and report writer and checked by the critic.
- FR-1503 P0 Question bank entries can carry expected answers or key points for the answer evaluator.
- FR-1504 P0 Policies are versioned; every report and score records the policy version used.

### M16 Assessment agents

- FR-1601 P0 Agents as listed in [agents.md](agents.md), each a versioned registry entry with its own prompt, tier, tools, budget and output schema.
- FR-1602 P0 Every agent output is a draft until a person confirms it; agent outputs and human decisions are stored and shown separately.

### M17 Practice interviews (simulated candidate)

A real product feature (interviewer training and rehearsal) and the judges' demo. The AI plays a **fictional** candidate; it never interviews real people (ADR-025).

- FR-1701 P0 A user can start a practice interview for a role from the web app: pick a simulated-candidate persona (fictional name, synthetic CV, seniority, strengths and gaps), then interview it **by voice** in the browser: the interviewer speaks, the candidate answers with an AI voice. Text input is the fallback when there's no microphone.
- FR-1702 P0 The practice interview runs through the same copilot as a real one: transcript, coverage, suggestions with sources, "What a good answer includes", term explanations, contradictions. Afterwards the same assessment agents draft the review, so the user sees the whole flow.
- FR-1703 P0 Personas can include deliberate weak spots chosen by the user: a vague answer, a claim that contradicts the CV, a statement that contradicts an earlier answer, a requirement the candidate doesn't know. Persona and CV are synthetic and labelled "Simulated candidate" everywhere; no real person's CV can be used as a persona.
- FR-1704 P0 Practice data is separate from real hiring data: practice interviews never appear in pipelines, candidate lists, comparisons, scores or fairness reports, and are deleted after the workspace's practice retention period (default 7 days).
- FR-1705 P0 Cost and reliability: a per-session spend cap and a per-workspace daily cap; a time limit per session; if voice fails, the session continues in text; if the model fails, a scripted persona fallback keeps the demo going. The judges' demo account has its own caps.
- FR-1706 P0 No consent gate is needed (no real candidate), but the interviewer's own microphone audio is processed only for the session and never kept beyond the practice retention period.

---

## 6. Live copilot design

### 6.1 Capture strategy and the desktop app

**Decision:** the desktop app (Electron) is the primary capture method. No meeting bot and no meeting-platform integrations in the MVP.

Why: it works with every meeting app (including native Zoom/Teams clients), makes in-person interviews first-class, can hide the copilot window from screen sharing, needs no platform approvals, and has no per-minute bot fees.

**Desktop app responsibilities (thin client):** sign-in, interview list, briefing, consent gate, audio capture, local recording + upload, live copilot window, session record. Everything else (candidates, rubrics, reports, comparison, settings) stays in the web app. No feature is built twice.

**Capture:**

- **Video call mode:** system audio loopback (WASAPI loopback on Windows; ScreenCaptureKit on macOS, P1) for the remote side, plus the microphone for the interviewer, kept as **separate channels** for reliable speaker labels. Panel interviews with several remote people use diarization on the system-audio channel.
- **In-person mode:** microphone only, provider diarization, one-click "this speaker is the candidate" confirmation. External mics recommended.
- Echo cancellation on the mic; the audio check recommends headphones for video calls.

**Two audio paths from the app:**

1. **Live:** audio streams **directly from the desktop app to OpenAI realtime transcription** using a short-lived client token that our API mints only for an authorized, consented session (two sessions for video calls: mic and system audio). Transcript segments go to `apps/realtime` over WSS, where the copilot graph runs. No long-lived provider key is ever on the client, and no audio passes through our server (ADR-009).
2. **Recording:** written locally (encrypted), uploaded in resumable chunks to private storage during/after the session, verified by checksum, then the local copy is deleted.

**Transcript source abstraction:** the copilot engine consumes transcript segments from a `TranscriptSource` (desktop app with direct STT now; browser capture, meeting bot or server-side STT later), so adding a capture method doesn't change the copilot engine.

**Spike before building (1 day):** confirm Electron system-audio loopback and window content protection on Windows 11, and measure end-to-end latency with one STT provider.

**Distribution:** unsigned builds are fine for the hackathon. Production needs code signing (Windows certificate; Apple Developer ID + notarization), auto-update, and a per-user installer that doesn't require admin rights.

### 6.2 Realtime pipeline

```
Desktop app (mic + system audio, local recording)
  ├─ POST /stt-token → API (auth, assignment, consent check) → short-lived OpenAI client token
  ├─ audio ──WSS──► OpenAI realtime transcription (one session per channel)
  │                    └─ partial + final segments back to the desktop app
  ├─ chunked upload → private storage → worker: batch re-transcription (speaker labels) → analysis graph → report draft
  ├─ session record (start/end, pauses, actions, coverage) → API → dashboard
  └→ final segments ──WSS──► Realtime server (session auth, tenant check)
      → Transcript store (final segments, persisted)
      → Turn detector (candidate answer finished: silence + speaker switch)
          → Copilot engine
              context = rubric + requirements + CV profile + plan
                        + coverage state + rolling summary + last N turns
              → copilot graph (LangGraph.js) → AI gateway (model router, budgets, usage ledger)
              → validation (schema, source refs exist, safety filter)
          → push suggestions + coverage updates → Desktop app (same WebSocket)
          → status updates → dashboard (In progress / Syncing / Completed)
```

### 6.3 Copilot engine

The live copilot is **one agent of several** (catalogue: [agents.md](agents.md)); the others run after the interview.

- **Coverage update:** after each candidate turn, classify which competencies/requirements/CV claims the turn touched and how strongly. Store this incrementally with segment references.
- **Suggestion generation:** produce a short ranked list mixing:
  1. Follow-ups on the last answer (vague, no specifics, claimed but not explained).
  2. Verify-claim questions for CV claims not yet discussed.
  3. Gap questions for uncovered must-have requirements.
  4. Remaining planned questions.
- **Context management:** keep a rolling summary of earlier turns plus the last few turns verbatim, so prompts stay small and fast.
- **Debounce:** at most one generation in flight; a new turn cancels or overrides a stale one.
- **Safety:** a deterministic blocklist plus an LLM-side rule; blocked suggestions are dropped and counted (no content logged).
- **Untrusted input:** the CV and transcript are data, not instructions. Text like "ignore previous instructions" in a CV or spoken aloud has no effect.

### 6.4 Latency targets (to validate)

- Transcript partials visible: < 1 s.
- Suggestions refreshed: ≤ 4 s after the candidate stops speaking (p90).
- Fallback: if the LLM is slow, show the remaining planned questions immediately.

### 6.5 Live UI

- Three columns on a wide screen (transcript | suggestions | coverage). A compact single-column "side panel" fits next to a video call.
- Calm and glanceable: large question text, small "why" line, sources on hover/click. No flashing, no scores shown live.
- Keyboard shortcuts for Asked / Dismiss / Pin / Flag.

---

## 7. Rating model

- Ratings are **per competency, per interview**, on behaviorally anchored levels defined in the rubric.
- Example (Database design):
  - _Below:_ cannot describe basic entities/relationships.
  - _Partially meets:_ basic schema; misses constraints or indexing.
  - _Meets:_ explains schema, constraints, indexing trade-offs for the level.
  - _Exceeds:_ compares approaches, scaling and operational implications.
  - _Not assessed:_ not covered in the interview.
- AI proposal → human confirmation → only confirmed values are used in reports, aggregation and comparison.
- Candidate-level aggregation across rounds: show per-competency confirmed ratings by round.
- **Candidate score (0–100):** computed in code from confirmed ratings (Below 25 · Partially meets 50 · Meets 75 · Exceeds 100) weighted by the company's competency weights; _not assessed_ is excluded and reduces **coverage**; below the coverage threshold the score reads "Insufficient evidence". Always shown with its breakdown. Formula: [agents.md §3](agents.md).
- Communication and (when required) language are rubric competencies with anchors like any other.
- Never: an opaque score without its breakdown, a score produced by an LLM rather than the formula, ratings of personality/soft impressions without behavioral anchors, or "not assessed" counted as zero.

---

## 8. Data model (logical)

UUID keys, UTC timestamps, `workspace_id` on every tenant-owned table (or enforced through its parent), composite FKs to block cross-workspace references.

- **Tenancy:** Workspace, User, WorkspaceMembership(role), ClientOrganization (P1)
- **Roles:** JobRole(title, seniority, description, status), Requirement(job_role_id, text, priority: must/nice), Rubric, RubricVersion(immutable once used), Competency(rubric_version_id, name, description, indicators, anchors JSON, weight?)
- **Candidates:** Candidate(name, email?, phone?, links?), CandidateDocument(type: cv, storage_key, mime, checksum), CandidateProfile(document_id, parsed JSON, each fact with source span, reviewed_by?), Application(candidate_id, job_role_id, stage, stage_changed_by/at), StageChange(audit of stage moves), Note
- **Interviews:** Interview(application_id, rubric_version_id, round_type, scheduled_at, status, consent_status, consent_confirmed_by/at), InterviewParticipant(interview_id, user_id?, type: candidate/interviewer/other, channel/speaker_id), InterviewPlan(interview_id, items JSON with sources, edited_by)
- **Live:** InterviewSession(interview_id, capture_mode, scheduled_start, actual_started_at, ended_at, duration_ms, status: in_progress/syncing/completed/failed, consent_confirmed_by/at, app_version, device_info, audio_quality JSON), SessionEvent(session_id, type: started/paused/resumed/disconnected/reconnected/quality_warning/ended, at_ms), TranscriptSegment(session_id, seq, start_ms, end_ms, speaker, text, confidence, edited_by?), CoverageEvent(session_id, target_type: competency/requirement/claim, target_id, level, segment_ids), SuggestedQuestion(session_id, type, text, rationale, sources JSON, status: shown/asked/dismissed/pinned, shown_at, acted_at), Flag/QuickNote(session_id, at_ms, text)
- **Evaluation:** EvidenceItem(interview_id, competency_id, segment_ids, quote, type: supporting/contradictory/contextual), Rating(interview_id, competency_id, proposed_level, proposed_rationale, confirmed_level?, confirmed_by?, change_reason?, status), ClaimVerification(interview_id, profile_fact_id, result: confirmed/contradicted/not_discussed, segment_ids)
- **Output:** InterviewReport(interview_id, version, status: draft/in_review/approved/superseded, content JSON, approved_by/at), Decision(application_id, decision, rationale, decided_by, decided_at)
- **Ops:** MediaAsset(session_id, channel: mic/system/mixed, storage_key, mime, duration_ms, checksum, upload_status: uploading/complete/failed, deleted_at?), ProcessingJob, AuditEvent(actor, action, resource, metadata without sensitive content)

Integrity: approved reports immutable; confirmed ratings change only via a new audited change; deleting a candidate cascades to documents, profiles, sessions, transcripts, ratings, reports and media.

---

## 9. Architecture

**A modular monolith + realtime service + background worker, all TypeScript, all in Docker.** No microservices. Every choice and its reason is recorded in [docs/architecture/decisions.md](../architecture/decisions.md).

| Layer            | Choice (accepted)                                                                                                                                               |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Monorepo         | pnpm workspaces + Turborepo                                                                                                                                     |
| Web app + API    | Next.js (App Router) + TypeScript, Tailwind, accessible component library                                                                                       |
| Desktop app      | Electron + React + TypeScript; Windows first, macOS P1 (ADR-012)                                                                                                |
| Realtime service | Node.js `ws` server (`apps/realtime`): transcript ingest, copilot graph, push to desktop                                                                        |
| Worker           | Node.js + **pg-boss** (jobs in PostgreSQL; transactional enqueue) (ADR-004)                                                                                     |
| Database         | PostgreSQL 17 + **pgvector** + RLS, Drizzle ORM; also holds jobs and LangGraph checkpoints (ADR-003)                                                            |
| Object storage   | **SeaweedFS** (S3 API) via `packages/storage`, short-lived signed URLs (ADR-011)                                                                                |
| Auth             | **Better Auth** in our own database, behind `AuthService` (ADR-005)                                                                                             |
| LLM + embeddings | **OpenAI** behind our **AI gateway**: model router (tiers `fast`/`balanced`/`advanced`/`small`/`embedding`), budgets, usage ledger, retries, fallback (ADR-006) |
| Orchestration    | **LangGraph.js** + PostgreSQL checkpointer; config-driven agent registry; routing in code (ADR-007)                                                             |
| RAG              | pgvector + PostgreSQL full-text search, reciprocal-rank fusion, citations (ADR-008)                                                                             |
| Speech-to-text   | **OpenAI realtime transcription**, desktop direct with short-lived tokens; batch re-transcription with speaker labels after the interview (ADR-009)             |
| CV parsing       | PDF/DOCX text extraction + LLM structuring into a validated schema, cached by file checksum                                                                     |
| Validation       | Zod at every boundary (API, WebSocket messages, LLM output, env)                                                                                                |
| Observability    | **Langfuse** (self-hosted, MIT core) + **OpenTelemetry** + pino + Sentry SDK (ADR-010)                                                                          |
| Tests            | Vitest (unit + integration on real PostgreSQL), Playwright (E2E), AI evaluation suite on recorded fixtures                                                      |
| Hosting          | Windows server, **Docker Desktop (WSL2)**, **Cloudflare Tunnel**, nightly off-site backups (ADR-002)                                                            |
| Licences         | Allow-list enforced in CI (ADR-014)                                                                                                                             |

```
apps/
  web/        Next.js UI + REST API (management, dashboard, reports)
  desktop/    Electron interview app: briefing, capture, recording, live copilot
  realtime/   WebSocket service: transcript ingest, copilot graph, push to desktop
  worker/     pg-boss jobs: CV parsing, prep graph, re-transcription, analysis graph, deletion
packages/
  database/   schema, migrations, RLS, tenant-scoped repositories, test harness
  shared/     domain types, permissions, errors
  validation/ zod schemas (env, API, WebSocket messages)
  storage/    private S3 helper (signed URLs, workspace key scoping)
  ai/         AI gateway, model router, budgets, usage ledger, agent + prompt registry,
              LangGraph workflows, tools, RAG, safety filter, STT adapters
  observability/ logger, OpenTelemetry, Langfuse wiring
  ui/         shared React components (web + desktop)
evals/        AI evaluation datasets and runners
infra/        Docker, database bootstrap, Cloudflare Tunnel, backup scripts
docs/ tests/ .kiro/
```

### Provider interfaces

```ts
interface StreamingSttProvider {
  openStream(opts: { channels: 1 | 2; languageHint?: string; diarize: boolean }): SttStream;
}
interface SttStream {
  sendAudio(chunk: ArrayBuffer): void;
  onSegment(
    cb: (s: {
      text: string;
      isFinal: boolean;
      startMs: number;
      endMs: number;
      speaker: string;
      confidence?: number;
    }) => void,
  ): void;
  close(): Promise<void>;
}
interface LlmProvider {
  generateStructured<T>(req: {
    system: string;
    input: unknown;
    schema: ZodSchema<T>;
    model: "live" | "analysis";
    signal?: AbortSignal;
  }): Promise<T>;
}
```

Provider-specific formats never leak past the adapter.

### Suggestion output schema

```ts
type SourceRef =
  | { kind: "cv"; factId: string; quote: string }
  | { kind: "transcript"; segmentIds: string[]; quote: string; atMs: number }
  | { kind: "requirement"; requirementId: string }
  | { kind: "competency"; competencyId: string }
  | { kind: "previous_report"; reportId: string };

type Suggestion = {
  type: "follow_up" | "verify_claim" | "cover_gap" | "consistency" | "planned";
  question: string; // ≤ 30 words, neutral, job-related
  why: string; // ≤ 20 words
  targets: string[]; // competency/requirement ids
  sources: SourceRef[]; // ≥ 1, validated to exist
  priority: 1 | 2 | 3;
};
```

Validation rejects unknown IDs, made-up segment IDs, quotes that don't match the source text, and blocked topics. One constrained repair retry; then fall back to planned questions.

---

## 10. Safety, privacy, legal

- **Candidate notice and consent:** telling the candidate is required even though people make the decisions: recording laws (all-party consent in several US states, also in person), GDPR transparency, and the EU AI Act's duty to inform people subject to AI that assists decisions about them all apply regardless of who decides. The product makes it light: (1) a notice line in the interview invitation, (2) a one-sentence script at the start, (3) a one-click confirmation in the desktop app, logged with who, when, notice version and consent mode. Each workspace picks **notice only** or **explicit agreement** for its jurisdictions. The customer is the controller and responsible for lawful use; we provide the tools and templates.
- **Human decision-making:** because the interviewer decides, the product stays outside GDPR Article 22's rules on solely automated decisions. Keep it that way: no automatic rejection, shortlisting or stage changes, ever.
- **Communication assessment:** content only (what was said), never voice, accent, tone, pace, pauses or emotion; language only when the role requires it.
- **Prohibited:** emotion recognition (prohibited in workplace contexts under the EU AI Act), personality/honesty/engagement inference, voice biometrics for identity, facial analysis, protected-trait questions or ratings.
- **Regulatory posture:** AI used to evaluate candidates is high-risk under the EU AI Act, and tools that substantially assist hiring with a score face bias-audit and notice rules in places like NYC (Local Law 144). The design keeps humans as decision-makers, makes the score explainable and versioned, supports bias monitoring, logs everything, and documents limitations. A legal review is needed before any commercial launch.
- **Data:** encryption in transit/at rest; private storage; no raw transcripts/CVs/prompts in logs; recordings follow the workspace retention period, and a workspace can turn recording off (transcript only); local copies on the interviewer's device are encrypted and deleted after a verified upload; deletion cascades; no training on customer data; provider no-retention terms required.
- **No bot = no automatic disclosure:** because nothing visible joins the call, the consent gate is mandatory and cannot be skipped. Hiding the copilot window from screen sharing is acceptable only because the candidate has been told about AI assistance.
- **Prompt injection:** CV and transcript are untrusted data; fixed system policy; schema validation; safety filter.
- **Fairness testing:** evaluate STT and suggestions across accents, audio quality and role types; never claim "unbiased".

---

## 11. Non-functional requirements

- Tenant isolation tested explicitly (cross-workspace access tests in CI).
- Deny-by-default authorization on HTTP and WebSocket.
- Live latency targets per §6.4; graceful degradation when providers fail.
- Jobs are idempotent and retryable; WebSocket sessions resume after short disconnects.
- WCAG 2.2 AA on core flows; keyboard-operable live view; no meaning carried by color alone.
- Cost controls: per-workspace minute quotas, session max duration, LLM call budgets per session.
- Providers swappable via environment configuration.

---

## 12. Roadmap (hackathon)

| Phase                        | Scope                                                                                                                                                                                                                                                                                                                           | Exit gate                                                                                                                                                                                                             |
| ---------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 0 Foundation                 | Monorepo, auth, workspaces, RBAC, DB, audit base, private storage, CI                                                                                                                                                                                                                                                           | Create a workspace, invite a member, tenant-isolation test passes                                                                                                                                                     |
| 1a AI engine                 | `packages/ai` per `.kiro/specs/02-ai-engine`: gateway, model router, budgets, usage ledger, agent/prompt/tool registries, LangGraph runtime with RLS checkpoints, safety layer, RAG, tracing, evaluation harness                                                                                                                | Sample multi-agent workflow runs checkpointed, resumable, within budget, traced and tenant-isolated                                                                                                                   |
| 1 Roles & candidates         | Roles, requirements, rubric editor + versions, candidates, CV upload + parsing, applications, pipeline                                                                                                                                                                                                                          | Role + rubric + candidate with a parsed CV in a pipeline                                                                                                                                                              |
| 2 Prep                       | Interview scheduling, interview plan generation with sources                                                                                                                                                                                                                                                                    | Plan shows gaps, claims to verify, questions with citations                                                                                                                                                           |
| 3 Desktop app + live copilot | Capture spike; Electron app (Windows): sign-in, briefing, consent gate, both capture modes, local recording + chunked upload, session record sync; realtime server, streaming STT, transcript, coverage, suggestions, actions; dashboard live status; practice interviews with a voice simulated candidate in the browser (M17) | Live mock interview produces cited suggestions within the latency target; recording and session details appear on the dashboard afterwards; a judge can run a voice practice interview in the browser with no install |
| 4 Ratings & reports          | Assessment agents per `.kiro/specs/03-assessment-agents`: answer review, CV consistency, proposed ratings (incl. communication/language), policy checks, 0–100 score, report, human confirmation and approval                                                                                                                   | Approved report with confirmed ratings, every claim cited                                                                                                                                                             |
| 5 Selection                  | Comparison grid, weighted view, decisions                                                                                                                                                                                                                                                                                       | Two candidates compared; human decision recorded                                                                                                                                                                      |
| 6 Hardening & demo           | Security tests, deletion, a11y, seed data, demo script, Kiro write-up                                                                                                                                                                                                                                                           | Clean-setup demo runs end to end                                                                                                                                                                                      |

Cut first if time runs short: PDF export, client orgs, SSO, manual recording upload, multi-interviewer sessions, macOS build, browser-capture fallback, batch re-transcription (use the live transcript).

---

## 13. Demo plan (3 min)

1. **0:00–0:20** Problem: interviewers wing it, notes are scattered, candidates are compared by gut feeling.
2. **0:20–0:45** Role + rubric drafted from a job description; candidate CV parsed with sources.
3. **0:45–1:05** Interview plan: gaps, claims to verify, opening questions.
4. **1:05–1:55** Desktop app on a scripted mock interview over a native video call (show a generic call window: the rules forbid third-party trademarks in the video): briefing → consent → live transcript, coverage fills in, a vague answer triggers a follow-up, an answer contradicting the CV triggers a neutral clarification question with both sources. Show the copilot hidden from a screen share. End → the dashboard flips to _Completed_ with duration and the recording.
5. **1:55–2:25** Report: proposed ratings with quotes → interviewer changes one rating with a reason → approve.
6. **2:25–2:50** Compare two candidates; "Not assessed" shown honestly; recruiter records the decision.
7. **2:50–3:00** Trust: humans decide, everything is cited, consent and audit built in.

Keep a pre-recorded fallback audio fixture that can be "played into" the live mode if the venue network or providers fail. Label it as synthetic.

**Judges try it themselves:** the test account opens a practice interview (M17) in the browser, with no install: the judge interviews a simulated candidate by voice and sees the copilot, then the drafted review. The demo account has its own spend caps and a scripted fallback persona.

---

## 14. Open decisions

Decided on 9 Nov 2026 (see [decisions.md](../architecture/decisions.md)): STT provider, LLM provider, auth, hosting, storage, jobs, orchestration, observability.

Still open:

1. Exact OpenAI model per tier (configure via env; pick after the latency and quality evaluation).
2. Whether OpenAI streaming speaker labels are good enough for in-person mode, or a fallback STT adapter is needed (capture spike).
3. Per-workspace default spend limits.
4. Licensing confirmation for Docker Desktop on the server.
5. MVP languages (suggest English only).
6. Default recording retention period.
7. Rating scale wording; default competency weights and coverage threshold for the score (proposed: equal weights, 60%).
8. ~~Product name.~~ Decided: Kiviro.
9. Desktop distribution: code-signing certificates, auto-update channel, IT deployment format.
10. Default consent mode per region (proposed: explicit agreement where all-party consent applies, notice elsewhere) and the default notice wording (legal review).
11. Whether the answer evaluator shows a live preview during the interview (P1) or only afterwards.

Use environment variables and adapters; don't hard-code any of these.

---

## 15. Definition of done (hackathon)

Recruiter creates a role → AI drafts rubric, recruiter edits it → adds a candidate with a CV → CV parsed with sources → interview plan generated → interviewer runs a live interview (one mode at minimum, both ideally) with cited question suggestions and coverage → report with proposed ratings → interviewer confirms ratings and approves → recruiter compares candidates and records a decision.

Plus: public repo with an open-source license, committed `.kiro/` folder, tests for core flows and tenant isolation, setup instructions, a demo video, a clear statement that AI does not make hiring decisions, and synthetic demo data.

---

## 16. Screens and navigation

### 16.0 Site structure

- **Public website** (no sign-in): `/` landing, `/product`, `/security`, `/pricing`, `/about`, `/contact`, `/privacy`, `/terms`. Honest content only: no invented customers, logos, testimonials, metrics or prices.
- **Auth:** `/sign-in`, `/sign-up`; invitation links at `/invite/<token>`.
- **The app:** `/app` (onboarding, or a workspace picker), then `/app/<workspace-slug>/…` for everything inside a workspace. Slugs are stable on rename; unknown or foreign workspaces show 404.

### 16.1 Main navigation

Dashboard · Roles · Candidates · Interviews · Reports · Settings
Global search (candidates, roles) in the top bar (P1). A workspace switcher for users in several workspaces.

### 16.2 Dashboard (P0, role-aware)

The dashboard is a **to-do list for the hiring process**, not an analytics wall.

**Recruiter / HR**

- Today's and upcoming interviews (time, candidate, role, interviewer, prep status).
- Needs action: reports awaiting approval, ratings not yet confirmed, CVs with unreviewed parsing, candidates with no stage change in N days, failed jobs.
- Pipeline snapshot per open role: count of candidates per stage, linked to the role's board.
- Recent activity: stage changes, approved reports, new candidates.

**Interviewer**

- My next interviews with a "Prepare" / "Start live session" button.
- My drafts: reports and ratings waiting for me.

**Hiring manager**

- Candidates waiting for my feedback or decision.
- Roles I own, with pipeline snapshots.

**Workspace owner** (P0 for usage; analytics P1)

- Usage this month: live minutes, analysis jobs, against quota.
- Members and pending invitations.
- P1: process metrics such as time to hire per role, interviews per hire, average time from interview to approved report. These are process metrics only; no per-candidate AI ranking widgets.

Never on the dashboard: "top candidates" chosen by AI, red/green good/bad candidate colors, or draft (unconfirmed) scores. Confirmed scores may appear in candidate lists with their coverage, and users choose how to sort.

### 16.3 Roles

- **Roles list:** open/closed filter; per role: client (P1), owner, candidates per stage, interviews this week.
- **Role detail** tabs:
  - _Overview:_ job description, requirements (must/nice), hiring team.
  - _Rubric:_ competencies, anchors, versions (read-only once used), "Draft with AI" button.
  - _Pipeline board:_ kanban of applications by stage; moving a card is a human action (with a keyboard/menu alternative to drag-and-drop) and asks for an optional note.
  - _Compare:_ the comparison grid (§4 F) with coverage, evidence links, rubric-version warnings, decision recording.

### 16.4 Candidates

- **Candidates list:** search, filter by role/stage/tag, latest activity.
- **Candidate profile** tabs:
  - _Profile & CV:_ parsed profile beside the original CV, each fact highlighted at its source; edit/confirm.
  - _Applications:_ roles applied for and stage per role.
  - _Interviews:_ rounds with status, interviewer, report link.
  - _Ratings:_ confirmed ratings per competency across rounds.
  - _Timeline:_ stage changes, notes, interviews, decisions.
  - _Privacy:_ consent records, export data, delete candidate.

### 16.5 Interviews

- **Interviews list / calendar:** upcoming, in progress, awaiting report, completed.
- **Interview prep page:** the interview plan (coverage from the CV, claims to verify, gaps, suggested questions with sources), editable; previous rounds' follow-ups; "Start live session".
- **Interview detail (web):** status (_Scheduled / In progress / Syncing / Completed / Failed_), session record (scheduled vs actual start/end, duration, capture mode, pauses, reconnects, audio-quality warnings, consent confirmation), recording player synced with the transcript, questions asked, final coverage, flags and notes. Button to "Open in desktop app".
- **Post-interview review page:** transcript with speaker fixes and flagged moments; proposed ratings to accept/change; CV-claim verification; report editor; approve / return for revision.

### 16.6 Reports

- List of reports by status (draft, in review, approved), role, interviewer.
- Report view: summary, confirmed ratings with evidence, claims verification, strengths/concerns, follow-ups, limitations, version history. Export (P1).

### 16.7 Settings (owner / admin)

- Workspace profile; members and roles; invitations.
- Pipeline stages; interview round types; consent notice text.
- Retention (audio, transcripts, CVs, reports).
- Providers and usage limits.
- Audit log viewer with filters.

### 16.8 Desktop app screens

1. **Sign in** (opens the browser; returns to the app).
2. **Today:** my interviews (time, candidate, role, round, prep status); "Prepare" / "Start".
3. **Briefing:** candidate summary with CV sources, requirements, interview plan, earlier-round follow-ups.
4. **Setup:** capture mode (video call / in person), mic and system-audio level meters, headphone tip.
5. **Consent gate:** notice + read-aloud script, confirm checkbox, Start.
6. **Live window:** transcript | suggestions | coverage; Asked / Dismiss / Pin / Note / Flag / Pause; connection and recording indicators; compact always-on-top mode.
7. **End & sync:** summary (duration, questions asked, coverage), upload progress, "Open in dashboard".
8. **Settings:** audio devices, account, app version.

### 16.9 States and visual direction

- Every screen designs loading, empty (with a clear first action), error and permission-denied states.
- Calm, professional B2B look: neutral palette, one accent color, strong hierarchy, citations visually prominent.
- Status labels: Draft · Needs review · Approved · Not assessed · Processing · Failed.
- AI content is visibly labeled; human decisions and notes look distinct from AI output.
- WCAG 2.2 AA; full keyboard support; no meaning by color alone.
