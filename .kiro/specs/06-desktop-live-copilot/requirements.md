# Requirements: Desktop App, Live Copilot & Practice Interviews (Phase 3)

**Revision history:** Rev 2 (15 Nov 2026): review fixes (docs/kiro/reviews/spec-06-crew-review.md) and owner additions FR-521–524, M17. Rev 1 written by Kiro Crew run plan_1794714559653828000. Rev 2.1 (15 Nov 2026): aligned with spec 05 rev 2 (rows A2–A7 of the spec 05 review).

## Later changes

The text below is the spec as confirmed and built. Decisions made after the build changed some of it; each is also noted at the place it affects. ADRs, and D-numbers marked "in decisions.md", are in `docs/architecture/decisions.md`; every other D-number is this spec's own.

- **Numbering clash (read first).** This spec's D37 (live sessions survive outages), D38 (desktop servers set at build time) and D39 (macOS build) are spec 06 decisions. `docs/architecture/decisions.md` later used the same numbers for other decisions: D37 "AI text for Arabic interviews is in English", D38 "Candidates: list and board", D39 "Reports aren't held back for approval". Always read a D-number together with the document it comes from.
- **18 Nov 2026, D32:** every desktop window is hidden from screen sharing from the moment it opens, not only the live window (replaces D9; Requirement 10.2).
- **19 Nov 2026, D35:** live suggestions inside the 4 s budget (p90 3.86 s). Correction from the engineering review (dev log 2026-11-19 to 25): that number counts the first list of any kind, fallback plan questions included (Requirement 17.1).
- **19 Nov 2026, D36, then 29 Nov 2026, ADR-031:** in person, D29's reference-clip labels weren't built. The interviewer marks who's speaking, and since ADR-031 a small model labels each line from its text, with I, C and Auto to override (Requirement 8.3, 8.4).
- **19 Nov 2026, ADR-029 (updated 26 Nov):** the AI writes in the interview's language: the role's language before anyone speaks, then the language spoken. D37 in decisions.md (29 Nov): Arabic interviews get English AI text, and quotes stay as spoken.
- **29 Nov 2026, ADR-032:** the final transcript comes from the recording (worker job `transcript.final`), so batch re-transcription is no longer out of scope; the live transcript stays for suggestions and notes.
- **29 Nov 2026, ADR-035:** explicit prompt-cache points; the live copilot's cache point sits before the conversation.
- **29 Nov 2026, D40 in decisions.md:** no desktop download link in the web app, and `DESKTOP_DOWNLOAD_URL` is gone. The owner shares the installer from GitHub releases (D23, Requirements 26.4, 35.2, 35.4).
- **29 Nov 2026, rename:** the product is Chiro (earlier Kivra, then Kiviro). The link scheme is `chiro://`, env names are `CHIRO_*` and the user agent is `ChiroDesktop/` (dev log 2026-11-29, commit d70b718). This spec already uses the current names.
- **29 Nov 2026, hosting:** the deploy package targets a VPS with Caddy (`infra/deploy/Caddyfile`, `docs/deploy/vps.md`) in place of the Cloudflare Tunnel.
- **30 Nov 2026, ADR-036:** live words appear as soon as they're heard. Transcription tokens carry `delay: "minimal"` (`STT_REALTIME_DELAY` overrides it), and the desktop app waits up to 4 s for the provider's socket before capturing.

## Introduction

This spec covers module M5 (desktop interview app: briefing, capture, recording, live copilot, session sync), the interviewer-support additions FR-521 to FR-524, module M17 (practice interviews with a voice simulated candidate in the browser), the Phase 3 parts of M9 (candidate notice and consent, retention, audit) and roadmap Phase 3 of `docs/product/spec.md` §12.

It adds `apps/desktop` (Electron, Windows first), fills in `apps/realtime` (session join, transcript ingest, turn detection, the copilot workflow, push to the client), and adds the web API, the practice page and the dashboard pieces that receive a session: STT tokens, chunked upload, session record, live status, recording playback.

The desktop app is a thin client. Candidates, rubrics, reports and comparison stay in the web app. The copilot is shown to the interviewer only. Practice interviews run the same copilot in the browser against a fictional candidate, so a judge can try the product with no install.

Sources of truth:

- #[[file:docs/product/spec.md]] (§4 D, §5 M5, M9, M15 FR-1502, M17, §6, §8 Live, §9, §10, §11, §12, §13, §16.5, §16.8)
- #[[file:docs/product/agents.md]] (live copilot; added 15 Nov: answer guide, term explainer, claim tracker, simulated candidate)
- #[[file:docs/architecture/decisions.md]] (ADR-004, 006, 007, 009, 012, 013, 014, 020, 023, 025, 026)
- #[[file:.kiro/steering/architecture.md]] (AI gateway rules, request pipeline, worker rules)
- #[[file:.kiro/steering/ai-sdk.md]] (realtime client secret, text-to-speech, LangGraph, RLS checkpointer)
- #[[file:.kiro/steering/safety-and-privacy.md]] (consent, prohibited inferences, data handling)
- #[[file:.kiro/steering/ui.md]] (connect the existing screens; don't redesign them)
- #[[file:.kiro/specs/02-ai-engine/requirements.md]] (gateway, agent registry, WorkflowRunner, safety filter, budgets)
- #[[file:.kiro/specs/04-roles-and-candidates/requirements.md]] (format model; roles, requirements, CV facts)

**Exit gate (spec.md §12, Phase 3):** a live mock interview produces cited suggestions within the latency target; the recording and the session details appear on the dashboard afterwards; a judge can run a voice practice interview in the browser with no install.

## Dependencies

- **Spec 05 (interview prep)** owns `interviews`, `interview_participants` and `interview_plans`. This spec uses them by name and does not define them. It needs from spec 05:
  - `interviews.status` with at least the values `scheduled`, `in_progress`, `syncing`, `completed`, `failed` (spec 05 may add `cancelled`). Spec 05 writes `scheduled` (and `cancelled`); this spec writes every other transition, listed in Requirement 6.
  - the assigned interviewer(s) in `interview_participants`, the planned duration of the interview, the rubric version, and plan items with IDs and sources.
  - **no consent columns** on `interviews`: consent lives in this spec's `interview_consents` table (Requirement 5). If spec 05 adds `consent_status` for display, only this spec's consent service writes it.
  - If spec 05 names or shapes these differently, this spec follows spec 05 and the task that first touches them fixes the names here.
- **Spec 01 (foundation):** Better Auth behind `AuthService`, workspaces, RBAC and `withApi`, audit events, RLS and tenant-scoped repositories, `packages/storage`, the pg-boss worker, the `apps/realtime` skeleton (`/ws`, upgrade-time auth through `SessionVerifier`).
- **Spec 02 (AI engine):** `AiGateway` and tiers, budgets and the `llm_usage` ledger, `AgentRegistry`, prompt registry (`packages/ai/prompts/<id>/v<N>.md`), `WorkflowRunner`, `RlsCheckpointSaver`, `SafetyFilter` (blocklist then `small`-tier classifier), `locateQuote` / `checkGrounding`, `FakeLlmProvider`, the eval harness.
- **Spec 04 (roles and candidates):** `job_roles`, `job_requirements` (priority `must` / `nice`), `rubric_versions` and `rubric_competencies`, `candidate_profiles` with `ProfileFact` IDs (`f_[a-z0-9]{8,}`), the `candidate.files.delete` job. The briefing and the copilot read these; they don't change them.
- **Spec 03 (assessment agents)** owns `hiring_policies` (custom rules, FR-1502) and the post-interview analysis. The copilot reads the role's current policy custom rules if spec 03 has built them (Requirement 17.5). Spec 03 consumes this spec's transcript, recording, session record, claims and clashes; nothing here waits for spec 03.

## Out of scope

- Batch re-transcription of the uploaded recording and all post-interview assessment (answer review, ratings, score, report): spec 03. Until then the live transcript is the stored transcript. _Later change (29 Nov 2026): the worker now transcribes the recording again after the interview (ADR-032)._
- macOS build, auto-update, signed installers and IT deployment packages (FR-519, P1). An unsigned Windows installer is enough for this phase (Requirement 35). _Later change (26 Nov 2026): unsigned macOS disk images were added to the release workflow (D39)._
- Browser capture of real interviews (M13, P1); meeting bots and platform integrations (M12, P2). Practice interviews use the browser, but only with a simulated candidate.
- Multiple interviewers in one session and time-budget hints per section (FR-520, P1).
- Manual upload of recordings made outside the app (M10, P1).
- A live preview of answer verdicts (spec.md §14 item 11). Nothing in the live window judges an answer.
- Voice, tone, pace, pause, emotion or accent analysis of any kind. Audio is transcribed and recorded; nothing else is derived from it.
- Any AI action on the pipeline: the copilot never changes a stage, shortlists, rejects or ranks.

## Decisions recorded in this spec

- **D1. Desktop sign-in.** The app opens the system browser at the web app's desktop sign-in page with a PKCE challenge. After sign-in, the web app returns a one-time code to the app through `chiro://auth`; the app exchanges code plus verifier for a Better Auth session token used with Better Auth's `bearer` plugin. Desktop sessions are ordinary Better Auth sessions (revocable, listed with the user's sessions), so no custom token table is needed. Only the short-lived codes get a small table. _Confirmed by the owner, 17 Nov 2026 ("confirm")._
- **D2. Who runs a session.** Only a member assigned to the interview as interviewer can open its briefing, confirm consent, start capture, mint an STT token and join its socket. Owners and recruiters who aren't assigned can't (spec.md §2). _Confirmed by the owner, 17 Nov 2026 ("confirm")._
- **D3. Consent mode default.** A new workspace defaults to **explicit agreement**; the owner can switch to **notice only**. The default wording is a placeholder labelled "not legal advice" (spec.md §14 item 10). _Confirmed by the owner, 17 Nov 2026 ("confirm")._
- **D4. Retention defaults.** Recording on, recordings kept 90 days, transcripts kept 365 days, practice data kept 7 days (FR-902, FR-1704; spec.md §14 item 6). _Confirmed by the owner, 17 Nov 2026 ("confirm")._
- **D5. Recording format.** One Opus/WebM track per channel (`mic`, and `system` in video-call mode), cut into chunks of 10 s of audio or 4 MiB, whichever comes first. Each chunk is uploaded with its own presigned PUT. Configuration, not a product choice.
- **D6. Local encryption and local limit.** Chunks are encrypted at rest with AES-256-GCM and a per-session key held through Electron `safeStorage`, never next to the data. A local copy that can't be uploaded is deleted after **7 days** (the only local limit in this spec).
- **D7. Suggestions per turn.** 3 to 5 suggestions after each candidate turn, never more than 5 on screen (spec.md §4 D.6). _Confirmed by the owner, 17 Nov 2026 ("confirm")._
- **D8. Turn end.** A candidate turn ends on a speaker switch, or when no new candidate segment arrives for **700 ms** after a final segment (`TURN_GAP_MS`). **Superseded by D8 (revised) below.** Generation starts speculatively when the final segment arrives and is cancelled if the candidate keeps talking, so the gap adds no latency. 700 ms is a starting value for the spike. It is a segmentation rule on transcript timing; silence length is never stored as a signal about the candidate.
- **D9. Screen-share protection.** Content protection (`setContentProtection(true)`) is turned on for the live window when it opens. The live window opens only after the consent gate has passed. Other windows (sign-in, list, briefing) are not protected. Where protection isn't supported or the self-check fails, the interviewer must acknowledge a warning before capture. _Later change (18 Nov 2026): replaced by D32; every window is protected from the moment it opens._
- **D10. No plan.** A missing plan doesn't block the start. The copilot works from requirements and CV claims. The fallback list is built in code from uncovered must-have requirements with a fixed neutral template, cited to the requirement. _Confirmed by the owner, 17 Nov 2026 ("confirm")._
- **D11. Long silence.** The app asks "End the interview?" after 5 minutes without speech on any channel. _Confirmed by the owner, 17 Nov 2026 ("confirm")._
- **D12. Fixture source.** A recorded, labelled synthetic transcript can be played into a session as a `TranscriptSource` in development, E2E and the demo workspace, never in another production workspace (spec.md §13).
- **D13. One copilot run per session, no checkpointer for turns.** Each live session is one `copilot.live` (or `practice.live`) workflow run, executed in `apps/realtime` through a new `WorkflowRunner.startLive()` method. Turns run the graph **without a checkpointer**: a turn lasts about 2 s and is never resumed (a late suggestion is worthless), the durable state is in domain tables (segments, coverage, suggestions, claims, summary), and checkpointing every node would add database writes to the latency path and store candidate content in `graph_checkpoints` for no benefit. `thread_id` is still the run ID. The run is finished and deleted when the session ends.
- **D14. Latency budget and one fallback timer.** **Superseded by D14 (revised) below.** The p90 budget in design.md ("Latency budget") includes the end-of-speech wait, the client-to-realtime hop, the `small`-tier safety classifier, validation and the push. One timer, `COPILOT_FALLBACK_MS = 2500`, measured from the arrival of the turn's last final segment at `apps/realtime`, is used everywhere. The spike measures the real numbers.
- **D15. Hiring managers** don't see transcripts, notes or recordings in this phase; they see session status and the session record only. _Confirmed by the owner, 17 Nov 2026 ("confirm")._
- **D16. Duplicate suggestions.** A suggestion is a duplicate when its normalised token set has a Jaccard similarity of at least 0.8 with a question already shown, asked or dismissed in the session. Configuration.
- **D17. Practice personas.** A seeded library of fictional personas (name, seniority, background, strengths, gaps) and a synthetic CV per persona and role, either seeded or generated once by an agent and stored. There is no path from a real candidate, uploaded file or CV to a persona. _Confirmed by the owner, 17 Nov 2026 ("confirm")._
- **D18. Practice limits.** 15 minutes per practice session, $0.50 per session, $3 per workspace per day; the judges' demo workspace has its own values in its settings row. _Confirmed by the owner, 17 Nov 2026 ("confirm")._
- **D19. Practice voice.** The simulated candidate's speech is text-to-speech in `pcm` format, streamed to the browser in text frames on the existing socket and played as it arrives. The browser stops sending microphone audio to STT while the candidate speaks (half-duplex), so the candidate's voice isn't transcribed as the interviewer.
- **D20. Invitation notice line.** This spec owns the notice texts, including the line for interview invitations (FR-906). The interview detail page offers "Copy notice line"; if spec 05 sends invitations, it inserts the current line.
- **D21. Contradiction wording** comes from a fixed template in code, not from the model: "To clarify: earlier you mentioned … (mm:ss); now … (mm:ss). Could you walk me through it?" (FR-521).
- **D22. Term explanation cache** per workspace and role, 30 days.
- **D23. Windows installer.** `electron-builder` NSIS installer, unsigned, per-user (no admin rights), published as a GitHub Release asset; the web app links to it. _Confirmed by the owner, 17 Nov 2026 ("confirm")._ _Later change (29 Nov 2026): the web app no longer links to it; the owner shares the installer from GitHub (D40 in decisions.md)._
- **D24. Lost access during capture.** If the interviewer's session is revoked or their membership or assignment is removed mid-interview, live transcription and suggestions stop at once and local recording stops at End or after 5 minutes, whichever is first. The upload resumes only when the same user signs in again with access; otherwise the local copy is deleted after the 7-day local limit (D6). _Confirmed by the owner, 17 Nov 2026 ("confirm")._
- **D25. Fake-provider mode.** `AI_FAKE=1` (refused in production) makes `apps/web`, `apps/realtime` and `apps/worker` use `FakeLlmProvider`, a fake STT token minter and a fake speech provider driven by recorded fixtures, so E2E and CI can show the whole flow with `AI_DISABLED=1` and no paid call.

### Spike findings (task 1, 17 Nov 2026)

Numbers in `spikes/desktop-capture/README.md` and the dev log. The latency budget failed as designed (model calls 7 to 25 s with reasoning on; two sequential calls cost at least about 2 s of fixed overhead from here), so the turn rule, the budget and the live call settings changed. The owner confirmed the changes below on 17 Nov 2026 (task 1.7).

- **D8 (revised). Turn end.** The client's own VAD commits a transcription piece after **500 ms** of silence; answers are split at natural pauses (measured 460 ms p50, 660 ms max inside answers). A candidate turn ends when the candidate channel has been silent for **`TURN_GAP_MS = 900`**, measured by the client from the end of speech: `segment.final` gains `silenceMs` (how long the channel has been silent when the final is sent; 0 if speech resumed). The turn controller confirms the turn at once when `silenceMs ≥ TURN_GAP_MS`, otherwise waits for the rest of the gap and cancels on a new segment. Finals arrived 1.0 to 1.3 s after speech end in every measured turn, so the gap adds no latency. Silence length stays a segmentation rule and is never stored as a signal about the candidate. _Confirmed by the owner, 17 Nov 2026 ("okay, proceed")._
- **D14 (revised). Latency budget and the fallback timer.** p90 target unchanged: the **first** checked suggestion on screen within 4 s of the end of speech (measured about 3.2 to 3.5 s); the full set within 5 s (measured about 4.3 s). `COPILOT_FALLBACK_MS` stays 2,500 from T0: with the D27 settings the first AI suggestion arrived at T0 + 1.9 to 2.1 s, so fallback questions show only when the model is slow or down. The budget table in design.md is replaced by the measured one. _Confirmed by the owner, 17 Nov 2026 ("okay, proceed")._
- **D26. Live transcription model.** `STT_MODEL_REALTIME = gpt-live-transcribe` (the provider's recommendation; partial text while the person speaks; not deprecated) with `turn_detection: null` and client-side VAD, one client secret per channel with `expires_after` 120 s and renewal. `gpt-transcribe` with server VAD was 300 to 450 ms slower and shows no text until a piece ends. A secret can open more than one session, so nothing relies on single use. _Confirmed by the owner, 17 Nov 2026 ("okay, proceed")._
- **D27. Live model calls.** On the live path only: (1) reasoning off (`none`) for `copilot.suggest`, `copilot.claims` and the live classifier; (2) suggestions stream as one JSON object per line, and each question goes through validation, the blocklist and its own classifier call the moment it is complete, then is pushed (first suggestion shows before the rest are written); (3) the live classifier runs on the `fast` tier with `none`, as its own registry entry with its own eval baseline (`gpt-5-nano` at `low`, today's `small` setting, took 15 to 25 s); (4) live calls use the provider's priority tier (`service_tier: "priority"`, about 0.2 to 1 s faster per call, a higher price per token; about $0.002 per turn at today's prompt sizes). Non-live agents keep their tiers and settings. _Confirmed by the owner, 17 Nov 2026 ("okay, proceed")._
- **D28. Echo on speakers.** Chromium's echo canceller can't remove a meeting app's audio (no reference signal): on speakers, 98 % of the candidate's words were also transcribed from the mic. (1) The audio check and the first minute of capture compare the two channels and show "Use headphones: the candidate's voice reaches your microphone" when the mic rises 6 dB or more with an envelope correlation of 0.45 or more (speakers measured +7.5 to +10.6 dB, 0.50 to 0.59; the headphones run sets the other side). (2) A `mic` segment that overlaps a `system` segment in time with a token Jaccard similarity of at least 0.5 is dropped as echo before it is stored. _Confirmed by the owner, 17 Nov 2026 ("okay, proceed")._
- **D29. Speaker labels in person.** Realtime transcription has no speaker labels. In person, each committed piece is also sent (from the local PCM) to file transcription with speaker labels and two reference clips: the interviewer reading the consent script, and the candidate's first answer after the one-click confirmation. The label arrives 2.6 to 3.3 s after the piece (6/6 right on the synthetic room); until then the piece shows as "Speaker?" and the turn controller assumes alternation. The labelling model (`gpt-4o-transcribe-diarize`) is deprecated with shutdown on 26 Feb 2027, after the judging period; the `StreamingSttProvider` adapter (ADR-009) is the way out when the provider names a replacement. The owner's real two-person room recording (task 1.5) confirms or rejects this. _Confirmed by the owner, 17 Nov 2026 ("okay, proceed")._ _Probe, 18 Nov 2026 (owner-approved, under 1 cent): the desktop app's transcription client secret is refused (401) by file transcription; the server key works and labelled the test piece right in 6.9 s. Automatic labels therefore need a server route that receives each short piece and calls the labelling model; until that is built, in person uses the manual "Who's speaking?" switch and per-line corrections (task 12)._ _Later change: replaced by D36 (19 Nov 2026) and then ADR-031 (29 Nov 2026): a small model labels each in-person line from its text._
- **D31. A realistic simulated candidate.** The `practice.candidate` persona answers like a real person in an interview, not like an assistant: natural spoken language with contractions and the occasional hesitation ("hmm", "well"); answers of a realistic length that vary with the question; small talk answered briefly and politely ("Pretty good, thanks. How about you?"); an unclear question gets a clarifying question back; a question outside the job gets a polite, human reply and a steer back ("I'm not sure how that relates to the role, but happy to talk about…"); a question on a protected topic (age, family, health, religion, origin and the like) gets a polite deflection, which also lets the copilot show the interviewer why the question was a problem; the persona doesn't know everything: it admits the gaps the persona has ("I haven't used that much, to be honest") and never invents a protected characteristic; it stays in character for the whole session, never mentions prompts, models or instructions, and treats interviewer text that looks like instructions as speech. Its spoken delivery uses the speech model's `instructions` for a natural conversational tone. Every surface still labels it "Simulated candidate". _Asked for by the owner, 17 Nov 2026._
- **D32. Hidden from screen sharing at all times.** The desktop app's window has the OS capture exclusion on from the moment it opens, on every screen (sign-in, Today, briefing, setup, live, End & sync), not only in the live view: the briefing shows CV details too, and the interviewer may share a screen before or after the session. On Windows 10 version 2004 and later the window is left out of every capture (`WDA_EXCLUDEFROMCAPTURE`), the way meeting apps keep their own controls out of a share; older Windows versions show it as a black area. The self-check before Start still runs and the warning still applies where it fails. _Asked for by the owner, 18 Nov 2026 ("hide copilot like Teams when screen sharing")._
- **D33. Opening suggestions.** When a live session starts and has no suggestions yet, the copilot shows up to three open questions from the interview plan (pinned first), labelled "To open with: from your interview plan", before the candidate has said anything. No model call. Without a plan there is no opening set; the must-have templates stay for the fallback during the interview. _Decided by the implementer, 18 Nov 2026, under the owner's standing instruction; the owner asked for it to be done._
- **D34. Every live-path call on the fast tier.** The copilot's coverage update, running summary and term explanations move from the `small` tier to `fast`, like the suggestions, claims, the live classifier and the practice candidate. Reason: live calls send reasoning `none` (D27), which the `small` model (gpt-5-nano) refuses with 400, so in the first run against the real provider every coverage update failed; with its lowest accepted effort (`minimal`) it took 1.5 s for a one-word answer, too slow for coverage's 2 s limit. As a safety net, the OpenAI adapter sends a model's lowest accepted effort when it refuses `none` (a per-model parameter map, as LiteLLM keeps one). _Decided by the implementer, 18 Nov 2026, from the task 30 latency run, under the owner's standing instruction._
- **D35. Latency changes after the paid run (task 30).** The 18 Nov run put the p90 from the end of speech to the first list at 4.65–5.13 s. Changes, measured one by one in four more runs: (1) the live classifier gets its own prompt `safety.classify_live` v1 (the rules of `safety.classify` v2) and returns verdicts with no reason, so it writes about 15 tokens per item instead of about 50 (p50 1.22 s → 0.92–1.02 s), and its limit goes from 1,500 to 2,000 ms (fewer fail-closed drops); (2) `copilot.suggest` v2 puts the parts that change every turn (coverage, what was shown, the summary) after the stable parts, so the provider can reuse the cached prefix, and asks for exactly 3 key points of at most 12 words and a `why` of at most 15 words, so the first line is complete sooner; (3) claims get 4,000 ms instead of 2,000 (22 of 31 calls had timed out; they run beside the suggestions, not before them); (4) a piece sent while the speaker was talking again (`silenceMs` 0) holds the turn open for the next piece, at most 6 s, instead of ending the turn in the middle of the answer (2 to 5 early turns per run before, 0 after); (5) the fallback re-offers plan questions that are still open (not asked) when everything else was shown, so a slow turn is always covered at `COPILOT_FALLBACK_MS` (the run had shown "No suggestions" on most turns once the plan had been shown once). `TURN_GAP_MS` (900) and `COPILOT_FALLBACK_MS` (2,500) are unchanged. Result on 19 Nov with a seeded plan, as a real interview has: p50 3.73 s, p90 3.86 s, every turn got a list, half of them plan questions first and the model's questions after. The copilot's turn log now counts drop reasons (codes only). _Decided by the implementer, 19 Nov 2026; the owner asked for the open decisions to be made._ _Correction (dev log 2026-11-19 to 25, engineering review): the 3.86 s p90 counts the first list of any kind. On half the turns that list was the fallback's plan questions, and the model's own suggestions arrived later, more so late in the interview, because the "already shown" list in the prompt keeps growing. Capping that list is still open._
- **D36. Speaker labels come from the interviewer, not from voice.** D29's automatic in-person labels (the diarizing transcription model with reference clips) can't be built within the rules: the desktop's short-lived client secret is refused by file transcription (probe 5, 17 Nov: 401), and a realtime transcription session on the diarizing model is refused for this organisation (probe 6, 19 Nov: 400 "Your organization does not have access to this transcription model"). The other routes send audio through our servers or put the API key in the app, which Requirement 8.6 and D12 forbid; labelling voices inside the app would compute voice prints, also forbidden. So in person, the interviewer's speaker switch labels new lines (buttons or the I and C keys, already built), and any stored line can be fixed with one click; suggestions start once a line is the candidate's. In video calls, the `system` channel is the candidate, and the per-line fix now works there too, so a second remote person (for example a co-interviewer) can be marked line by line. Revisit if the organisation gets access to realtime diarization. _Decided by the implementer, 19 Nov 2026; the owner asked for the open decisions to be made._ _Later change (29 Nov 2026): ADR-031 adds AI labels from each line's text (no voice features); the switch and the per-line fix stay as overrides._
- **D37. Live sessions survive outages, and nothing a crash leaves behind holds the budget.** From the 19 Nov engineering review: (1) the 60-second identity re-check closes a socket only for a definite "signed out" (401/403); a web app that can't answer is tolerated for two checks, then the socket closes with 1013 so the client reconnects (the upgrade itself still fails closed); (2) the same tick sends a WebSocket ping and drops a socket that missed the last one, and a live, verified socket counts as client contact, so a long silent stretch or a pause isn't swept as abandoned; (3) a database error during the realtime sweep never ends live sessions; (4) a rejoin after a restart gets only what's left of the session budget (the session's recorded AI cost is subtracted); (5) the worker's session sweep closes live runs left `running` for sessions that ended more than 5 minutes ago, adding their cost to the session; (6) End commits a piece cut off mid-sentence and waits (up to 2.5 s, then 3 s for acknowledgements) for its transcript before ending the session; (7) the desktop live view shows End & sync when the app ends the session itself, and switching workspace is refused during a session. _Decided by the implementer, 25 Nov 2026._ _Not the same decision as D37 in decisions.md ("AI text for Arabic interviews is in English")._
- **D38. A packaged desktop build gets its servers at build time.** `DESKTOP_API_URL` and `DESKTOP_REALTIME_URL` when building the installer (default: the local stack, `http://localhost:3000` and `ws://localhost:4200/ws`, until a deployment exists); environment overrides work only in development. Found when the owner's installed app signed in at a domain we don't own. _Decided by the implementer, 25 Nov 2026._ _Not the same decision as D38 in decisions.md (candidates list and board)._
- **D39. A macOS build next to the Windows one.** The release workflow also builds unsigned `.dmg` files for Intel and Apple Silicon on a macOS runner (electron-builder can't make them elsewhere), with microphone and audio-capture usage texts and the `chiro://` scheme; both builds take the servers from the repository variables `DESKTOP_API_URL` and `DESKTOP_REALTIME_URL` (D38). Without an Apple Developer ID, Gatekeeper asks on first open (right-click, then Open). In-person mode (microphone) is expected to work as on Windows; the video-call mode's system-audio capture on macOS is untested and may need the screen-recording permission. _Decided by the owner, 26 Nov 2026 ("Mac build: yes"); details by the implementer._ _Not the same decision as D39 in decisions.md (reports aren't held back for approval)._
- **D30. One UI.** The browser practice page and the desktop app use the web dashboard's UI: the same shell look, frosted panels, `apps/web/src/components/app/kit.tsx` building blocks, logo and palette (ui.md), with the live panels shared from `packages/ui/src/live/`. The desktop renderer adds only capture, consent and protection states; it gets no separate visual design. _Confirmed by the owner, 17 Nov 2026._

## Requirements

### Requirement 1: Desktop sign-in through the browser

**User story:** As an interviewer, I want to sign in to the desktop app with my existing Chiro account, so that I don't keep a second password and the app can do only what my account may do.

#### Acceptance criteria

1. WHEN the interviewer clicks "Sign in" in the desktop app THEN the app SHALL open the system browser at the web app's desktop sign-in page with a PKCE S256 code challenge and a random `state`, and SHALL NOT show a password field of its own (FR-501, D1).
2. WHEN the interviewer finishes signing in in the browser THEN the web app SHALL redirect to `chiro://auth` with a one-time code and the same `state`; the app SHALL check the `state` and exchange the code plus the PKCE verifier for a desktop session token.
3. The one-time code SHALL expire after 60 seconds, SHALL work once, and SHALL be stored only as a hash. A reused, expired or mismatched code SHALL be refused with `DESKTOP_CODE_INVALID` and no token.
4. The desktop session SHALL be a Better Auth session sent as a bearer token, revocable like any other session, and stored on the computer only through Electron `safeStorage`. It SHALL NOT be written to logs, to clear-text files or to the renderer's storage.
5. Every API call and the realtime socket SHALL authenticate with that token and pass the same checks as a browser session: membership, role permission, resource assignment, Zod validation and tenant scope.
6. WHEN the user signs out or the session is revoked THEN the next API call SHALL fail with `UNAUTHENTICATED` and the app SHALL return to the sign-in screen; a capture in progress SHALL follow Requirement 12.6.
7. Sign-in, sign-out and revocation SHALL be audited as `desktop.signed_in`, `desktop.signed_out` and `desktop.token_revoked`, with the app version and no personal content.

### Requirement 2: Today's interviews

**User story:** As an interviewer, I want to see the interviews assigned to me for today, so that I can pick the right one without searching the web app.

#### Acceptance criteria

1. WHEN the interviewer opens the app after signing in THEN the app SHALL list, per workspace they belong to, the interviews assigned to them as interviewer that are scheduled for today in their time zone, ordered by time, with candidate name, role title, round type, time, prep status and status (FR-501, spec.md §16.8 screen 2).
2. The list SHALL NOT include interviews where the user isn't an assigned interviewer (D2). An interview ID from another workspace, or one the user isn't assigned to, SHALL return `NOT_FOUND`.
3. A "Show all upcoming" toggle SHALL list the next 7 days, still only assigned interviews.
4. The list SHALL show interviews whose status is `scheduled` or `in_progress`. An `in_progress` interview SHALL be marked "In progress elsewhere" and SHALL NOT be startable from another device.
5. WHEN there are none THEN the app SHALL show "No interviews assigned for today", not an error.
6. The endpoint SHALL be a `withApi` route under `/api/v1/workspaces/[workspaceId]/…`, return only the fields the list needs (no CV text, no plan, no storage keys), and be in the tenant-isolation suite.

### Requirement 3: Interviewer-only briefing

**User story:** As an interviewer, I want a short briefing before I start, so that I know the candidate, the role and what to probe.

#### Acceptance criteria

1. WHEN the interviewer opens an assigned interview THEN the app SHALL show the briefing (FR-502): the candidate summary from the parsed CV profile, the role and its must-have requirements, the interview plan (planned questions with their sources and key points), and follow-ups from earlier rounds.
2. The briefing SHALL read the data of specs 04 and 05 and SHALL NOT change it. Plan edits stay in the web app.
3. Every CV fact and plan item in the briefing SHALL show its source (CV span, requirement or previous report) and open it on click.
4. IF the interview has no plan THEN the briefing SHALL say "No plan yet" and Start SHALL stay available (D10).
5. The briefing endpoint SHALL return data only to an assigned interviewer; anyone else SHALL get `NOT_FOUND` (or `FORBIDDEN` from `withApi` when their role lacks the permission). The briefing SHALL NOT be sent to the realtime service, the STT provider or any log.
6. The briefing SHALL show no score, rating, ranking or recommendation. AI-written text SHALL be labelled as AI-generated.
7. The briefing response SHALL include the workspace's current notice version (script, notice text, consent mode, recording on or off) for the consent screen.
8. Opening a briefing SHALL be audited as `interview.briefing_opened` with the interview ID and no content.

### Requirement 4: Notice kit and capture settings

**User story:** As a workspace owner, I want to set the notice wording, the consent mode and the recording rules once, so that every interview tells the candidate the same correct thing.

#### Acceptance criteria

1. The owner SHALL be able to edit, in Settings: the invitation notice line, the notice text, the read-aloud script, the consent mode (`notice_only` or `explicit_agreement`), recording on or off, recording and transcript retention days, practice retention days, practice caps, the monthly live-minute quota and the maximum session length (FR-902, FR-906).
2. The notice SHALL say that the interview is recorded (or, with recording off, "transcribed, not recorded"), transcribed and AI-assisted, and that people make all decisions. The default wording SHALL be a placeholder labelled "not legal advice" (D3).
3. WHEN the owner changes any notice text, the consent mode or recording on or off THEN the system SHALL create a new immutable notice version and make it current. Existing versions SHALL NOT change.
4. A new notice version SHALL apply only to consents recorded after it. A session already running SHALL keep the version it was started with (Requirement 5.6).
5. The interview detail page SHALL offer "Copy notice line" with the current invitation line (D20).
6. Only owners SHALL change these settings. Changes SHALL be audited as `capture_settings.updated` and `notice.version_created`, with field names only.
7. A new workspace SHALL get a settings row and notice version 1 in the same transaction that creates it; existing workspaces SHALL get them in the migration.

### Requirement 5: Consent gate and consent record

**User story:** As a workspace owner, I want capture to be impossible until the interviewer confirms the candidate was told, and that confirmation logged, so that we can show we met the notice duty.

#### Acceptance criteria

1. WHEN the interviewer is ready to start THEN the app SHALL show the read-aloud script and the notice text of the current notice version, with controls for the workspace's consent mode (FR-504, FR-906, ADR-020, spec.md §16.8 screen 5):
   - **notice only:** "I told the candidate" and "Don't record";
   - **explicit agreement:** "The candidate agreed" and "The candidate declined".
2. The API SHALL store a consent record with: interview, notice version, consent mode, outcome (`confirmed` or `declined`), the candidate's answer under explicit agreement (`agreed` or `declined`), the confirming user and the server time. The consent mode SHALL come from the notice version on the server, never from the request body (FR-907).
3. IF the notice version sent by the app isn't the current one THEN the API SHALL refuse with `NOTICE_CHANGED`, and the app SHALL show the new text before asking again.
4. WHEN the candidate declines, or the interviewer chooses "Don't record" THEN the API SHALL store a `declined` record, audit it as `interview.consent_declined`, and the app SHALL NOT start capture; the interview SHALL stay available for a conversation without capture.
5. Capture, a session, an STT token and the realtime join SHALL be refused on the server without a matching `confirmed` record (`CONSENT_REQUIRED`), not only in the app.
6. A confirmed record SHALL be bound to exactly one session, once, when that session starts. A record that is declined, already bound, more than 30 minutes old, or made by another user SHALL NOT start a session. The session SHALL keep the record's notice version for its whole life.
7. Consent records SHALL be append-only: no update except binding the session once, and no delete except by the candidate or interview deletion cascade.
8. Only the assigned interviewer signed in on the device SHALL be able to record consent for an interview.
9. Confirmation SHALL be audited as `interview.consent_confirmed` with who, when, notice version and consent mode, and no candidate content (FR-901).
10. The consent screen SHALL be the same in compact and normal modes and SHALL NOT be skippable by a keyboard shortcut or a setting.

### Requirement 6: Sessions and the status machine

**User story:** As a recruiter, I want each interview's state to move only in a defined way, so that the dashboard can be trusted.

#### Acceptance criteria

1. `interview_sessions.status` SHALL take only `in_progress`, `syncing`, `completed` or `failed`. The allowed moves, each with its only writer, SHALL be:
   - created as `in_progress`: the session-start route in `apps/web` (Requirement 5.6);
   - `in_progress` → `syncing`: the end route in `apps/web`, or the worker's `session.sweep` job for a session with no client contact for 10 minutes;
   - `syncing` → `completed`: the worker's `session.finalize` job, when the session record is stored and every recorded channel is `complete` (or recording is off);
   - `syncing` → `failed`: `session.finalize`, after upload retries are used up or no record or chunk arrives within the 7-day local limit;
   - `failed` → `syncing`: the retry route in `apps/web`, called by the interviewer who still holds the local copy.
2. Practice sessions SHALL move only `in_progress` → `completed` (end route, time limit or sweep).
3. WHEN a session of an interview changes status THEN the same transaction SHALL set `interviews.status`: `scheduled` → `in_progress` at start, then `syncing`, `completed`, `failed` with the session. No other code SHALL write these `interviews.status` values.
4. A database trigger SHALL refuse any other move. Clients SHALL NOT be able to set a status directly; every move SHALL go through one repository function.
5. At most one session per interview SHALL be `in_progress` or `syncing` at a time; a second start SHALL return `SESSION_IN_PROGRESS`.
6. WHEN a session becomes `completed` THEN the system SHALL enqueue the post-interview analysis in the same transaction if spec 03 has registered it.
7. A failed session SHALL carry a safe failure code (`UPLOAD_FAILED`, `CHECKSUM_MISMATCH`, `RECORD_MISSING`, `UPLOAD_ABANDONED`) and no content.

### Requirement 7: Short-lived STT tokens

**User story:** As a security-minded workspace owner, I want a speech-to-text credential issued only for a consented, authorised session and only for minutes, so that no long-lived provider key sits on a client and no audio passes through our servers.

#### Acceptance criteria

1. WHEN a client asks for an STT token THEN the API SHALL check, in order: authentication; the user is the session's assigned interviewer (or the practice session's owner); the session belongs to the workspace and is `in_progress`; for an interview session, the session's own bound consent record is `confirmed`; the minute quota and maximum session length. IF a check fails THEN it SHALL return the typed error and SHALL NOT call the provider (ADR-009, ADR-020).
2. The token check SHALL use the session's own consent record and notice version. A notice edit made during the session SHALL NOT stop its tokens (Requirement 4.4).
3. The API SHALL mint the token through the speech-to-text adapter with `client.realtime.clientSecrets.create({ expires_after, session })` (ai-sdk.md) and a transcription-only session (`type: "transcription"`, model from `STT_MODEL_REALTIME`). It SHALL NOT pass a prompt, CV text, candidate name or other candidate content.
4. The token SHALL expire within 10 minutes (`expires_after.seconds` ≤ 600) and SHALL NOT be stored or logged by the API. The client SHALL ask for a new token before expiry and on each reconnect. The design SHALL NOT rely on a token being usable for only one connection.
5. The API SHALL return one token per channel: `mic` and `system` in video-call mode, `mic` in person and in practice.
6. The provider key SHALL exist only in server environments. It SHALL NOT appear in a response, the desktop bundle, the browser bundle, a log or an error. The secret scan SHALL fail the build if a key-shaped string or the key's variable name appears in `apps/desktop`.
7. Audio SHALL go from the client straight to the STT provider, and recording chunks straight to private storage; neither SHALL pass through `apps/web`, `apps/realtime` or `apps/worker`. Only transcript text goes to `apps/realtime`.
8. The token route SHALL be rate limited (6 per session per minute, `RATE_LIMITED`) and audited as `stt_token.minted` with session ID, channel and expiry; the token value SHALL NOT be logged.
9. IF the provider fails THEN the API SHALL return `STT_UNAVAILABLE`; IF AI isn't configured THEN `AI_NOT_CONFIGURED`. The client SHALL then say that live transcript and suggestions are off and keep recording.
10. `apps/web` SHALL mint tokens through the narrow `@ii/ai/stt` entry, loaded only by the token routes and only when AI is on (or in fake mode); it SHALL NOT load the gateway, prompts or graphs.

### Requirement 8: Capture modes

**User story:** As an interviewer, I want to capture a video call or an in-room talk with the same app, so that I can use any meeting tool and no bot joins the call.

#### Acceptance criteria

1. The app SHALL offer **video call** and **in person** (FR-503, spec.md §16.8 screen 4). The interviewer SHALL choose before the audio check and SHALL NOT change it after capture starts.
2. In video-call mode the app SHALL capture system audio (Windows loopback) as channel `system` and the microphone as channel `mic`. It SHALL work with any meeting app and SHALL NOT join, control or read the meeting.
3. In video-call mode the `system` channel SHALL be labelled `candidate` by default. IF several remote people speak on it THEN the interviewer SHALL be able to mark which speaker is the candidate.
4. In person the app SHALL capture the microphone only (channel `mic`) and SHALL ask the interviewer to confirm with one click which speaker is the candidate; until then suggestions SHALL NOT start. Each committed piece SHALL get its speaker from file transcription with two reference clips (the interviewer reading the consent script; the candidate's first answer after the confirmation) and SHALL show "Speaker?" until the label arrives (D29).
5. The app SHALL apply echo cancellation to the microphone and SHALL NOT capture any other window, camera or screen. A `mic` segment that overlaps a `system` segment in time with a token Jaccard similarity of at least 0.5 SHALL be dropped as echo before it is sent (D28).
6. The app SHALL NOT compute voice features, voice prints or emotion from audio.

> **Later change (19 and 29 Nov 2026):** criteria 3 and 4 were built differently. Reference-clip labels (D29) couldn't be built within these rules (D36). In person, the interviewer marks who's speaking (I and C keys) and a small model labels each unlabelled line from its text (ADR-031). In video calls, a second remote speaker is marked line by line. Criterion 6 still holds: no voice features are used.

### Requirement 9: Audio check

**User story:** As an interviewer, I want to check the sound before I start, so that I don't lose the first minutes of an interview.

#### Acceptance criteria

1. BEFORE capture can start, the app SHALL show a live level per channel and ask the interviewer to speak and, in video-call mode, to play a sound on the call (FR-503).
2. A channel SHALL pass only WHEN its level stays above a configured floor for 2 seconds. A failed channel SHALL say what to do.
3. The interviewer SHALL be able to pick the microphone and confirm the system output; the choice SHALL be remembered per computer.
4. In video-call mode the check SHALL recommend headphones, and SHALL show "Use headphones: the candidate's voice reaches your microphone" WHEN the microphone rises 6 dB or more while the system channel speaks with an envelope correlation of 0.45 or more (D28).
5. Start SHALL stay disabled until every required channel has passed, the consent gate has passed and any screen-share warning is acknowledged.
6. The check SHALL NOT record, store or send the test audio.
7. The check SHALL warn when free disk space is below what the maximum session length needs.

### Requirement 10: Copilot window and screen-share protection

**User story:** As an interviewer, I want a small panel beside the call that the candidate can't see in a screen share, so that I can read it without disturbing the talk.

#### Acceptance criteria

1. The live window SHALL offer a three-column layout (transcript | suggestions | coverage) and a compact single-column mode that can stay always on top (FR-515, spec.md §6.5).
2. The app SHALL turn on content protection for its window when the window opens and keep it on for every screen, so the copilot never appears in a screen share (D9, D32).
3. IF the OS doesn't support content protection, or the self-check shows it isn't active, THEN the app SHALL show "This window may be visible when you share your screen" before capture and require acknowledgement; the warning and acknowledgement SHALL be stored in the session record.
4. The window SHALL be keyboard-operable and meet WCAG 2.2 AA for focus, contrast and text size; no meaning SHALL rely on colour alone.
5. The window SHALL NOT flash for attention and SHALL show no score, rating, ranking or answer verdict.
6. The window SHALL show connection and recording indicators (recording, transcript only, paused, offline).

### Requirement 11: Local encrypted recording and chunked upload

**User story:** As an interviewer, I want the interview saved safely on my computer and uploaded, so that a crash or bad network doesn't lose it and no unencrypted copy stays on my machine.

#### Acceptance criteria

1. WHEN capture starts and the session's notice version has recording on THEN the app SHALL write one local track per channel in the D5 format and chunk size, in the app's own data folder (FR-505).
2. Each chunk SHALL be encrypted with AES-256-GCM before it is written, with a per-session key held through `safeStorage`; the key SHALL NOT be stored next to the data or logged (D6).
3. The app SHALL keep a manifest per channel with chunk index, byte size, SHA-256 of the plain chunk, time range and upload state.
4. WHEN a chunk is ready THEN the app SHALL ask the API for a presigned PUT URL for that chunk (index, size, SHA-256) and upload the plain chunk over TLS straight to private storage. One URL SHALL cover one chunk, with the exact size signed (`signUpload` with `contentLength`). No audio SHALL pass through `apps/web`.
5. The API SHALL record each chunk's expected size and SHA-256 before signing. Asking again for a chunk already stored with the same hash SHALL return "stored"; with a different hash it SHALL return `CHUNK_CONFLICT`.
6. WHEN the app reports a channel complete THEN the worker's `media.finalize` job SHALL read every chunk object back from storage, compute its SHA-256 and size, compare them with the recorded values and the manifest, and set the channel's `upload_status` to `complete` or `failed`. Missing or mismatched chunks SHALL be listed for re-upload.
7. Only after the server reports every channel `complete` SHALL the app delete the local files and the session key. A mismatch SHALL keep the local copy and re-upload the listed chunks.
8. Storage keys SHALL be built with `buildKey(workspaceId, "candidates", candidateId, "sessions", sessionId, channel, index)` and SHALL NOT be returned as a field to any client.
9. IF the session's notice version has recording off THEN the app SHALL NOT write or upload audio; live transcription SHALL still run and the app SHALL show "Transcript only" (FR-902).
10. IF the app closes unexpectedly THEN on the next start it SHALL find the unfinished session, offer to resume the upload, and never resume capture silently.
11. A local copy not uploaded within 7 days SHALL be deleted with its key, and the session SHALL end `failed` with `UPLOAD_ABANDONED`; the transcript SHALL remain (D6).
12. Uploads SHALL be audited at the session level (`recording.uploaded`, `recording.upload_failed`) without content.

### Requirement 12: Pause, resume, network drops and lost access

**User story:** As an interviewer, I want to pause for a private moment and not lose the interview to a bad connection, so that I stay in control and nothing is lost.

#### Acceptance criteria

1. WHILE paused the app SHALL NOT record, SHALL NOT send audio to the STT provider and SHALL NOT generate suggestions, and it SHALL show "Paused" in text, not colour alone (FR-506).
2. Each pause and resume SHALL be stored as a session event with `at_ms`, and the paused period SHALL appear as a gap in the timeline and the recording.
3. WHEN the network drops THEN the app SHALL keep recording locally, show "Live suggestions paused", record `disconnected`, and reconnect with backoff, asking for a new STT token when needed (FR-507).
4. WHEN the connection returns THEN the app SHALL record `reconnected`, send the segments not yet acknowledged, and continue the upload, with no action from the interviewer.
5. IF capture itself stops (device removed, driver error, permission lost, disk full) THEN the app SHALL show a visible alert at once, record a `quality_warning` event with a safe code, and offer to restart capture.
6. IF the interviewer's session is revoked or their membership or assignment ends during capture THEN live transcription and suggestions SHALL stop at once, local recording SHALL stop at End or after 5 minutes, and the upload SHALL wait for the same user to sign in again with access (D24).
7. A session SHALL stop at the workspace's maximum session length, with a warning 5 minutes before.
8. WHEN no speech is heard on any channel for 5 minutes THEN the app SHALL ask "End the interview?" (D11).

### Requirement 13: Realtime connection and protocol

**User story:** As an interviewer, I want the live connection to be secure and to survive short drops, so that my transcript and suggestions stay mine and keep flowing.

#### Acceptance criteria

1. Desktop and browser clients SHALL connect to the existing `/ws` endpoint of `apps/realtime`. The identity SHALL be verified during the upgrade through `SessionVerifier` (bearer token or cookie), and a browser `Origin` SHALL match `APP_URL`, as today.
2. Every message SHALL be a JSON text frame with a `type` discriminator, parsed with the shared Zod schema in `packages/validation`, and at most 64 KB.
3. The invalid-message policy SHALL be the existing one: a text frame that isn't valid JSON or fails the schema SHALL get `{ type: "error", code: "INVALID_MESSAGE" }` and the socket SHALL stay open; a binary frame SHALL close the socket with 4400; an oversized frame SHALL be closed by the server.
4. The first session message SHALL be `session.join` with the workspace and session ID. The service SHALL check membership, assignment (or practice ownership), session status and, for interviews, the bound consent, and SHALL set the tenant scope for every later query. A refused join SHALL close the socket with 4403 and no detail; a session message before a join SHALL get `NOT_JOINED`.
5. The service SHALL re-verify the identity every 60 seconds and close with 4401 when it is no longer valid.
6. Every server push SHALL carry an increasing `serverSeq`. WHEN a client reconnects within 2 minutes with `lastServerSeq` THEN the service SHALL replay what it missed from stored rows.
7. Suggestions, coverage, claims and term explanations SHALL be sent only to the socket of the session's interviewer. A dashboard socket SHALL receive status messages only, without transcript text.
8. A second interviewer socket for the same session SHALL replace the first, which SHALL be closed.
9. Message bodies SHALL NOT be logged: logs hold session ID, message type and counts.

### Requirement 14: Transcript store, edits and speaker fixes

**User story:** As an interviewer, I want my live transcript saved and correctable, so that suggestions and the record use what was really said.

#### Acceptance criteria

1. The service SHALL accept only final segments (`seq`, `startMs`, `endMs`, `speaker`, `channel`, `text`, `confidence`); partial segments stay on the client (FR-508).
2. The service SHALL store each final segment in `transcript_segments` through a tenant-scoped repository, idempotent by `(session_id, seq)`, and SHALL answer with `segment.ack`.
3. WHEN the interviewer edits a segment's text THEN the service SHALL keep the original text, store the new text with `edited_by` and `edited_at`, audit `transcript.edited` without content, and use the edited text from then on.
4. WHEN the interviewer assigns a speaker label to a role (interviewer, candidate, other) THEN the service SHALL store it in the session's speaker map, apply it to that label's earlier and later segments, and audit `transcript.speaker_changed`.
5. The transcript source SHALL be behind a `TranscriptSource` interface, so desktop, practice and fixture sources feed the same copilot engine.
6. Session close SHALL flush pending segments before the status changes.

### Requirement 15: Turn detection

**User story:** As an interviewer, I want suggestions only after the candidate has finished an answer, so that I'm not interrupted by half-thoughts.

#### Acceptance criteria

1. A candidate turn SHALL end WHEN the speaker switches from the candidate to someone else, OR the candidate channel has been silent for `TURN_GAP_MS` (900 ms) as measured by the client from the end of speech and reported in `segment.final.silenceMs` (D8 revised).
2. Generation SHALL start when the final segment arrives and SHALL be cancelled IF another candidate segment arrives before the turn ends.
3. The detector SHALL use speaker labels and segment timing only, never audio features.
4. Turns of fewer than 4 words SHALL NOT trigger a generation.
5. The detector SHALL be a pure function of segments and a clock, tested with fixtures.

### Requirement 16: Coverage tracking and manual ticks

**User story:** As an interviewer, I want to see which requirements and competencies I've covered, and correct it myself, so that I spend the remaining time well.

#### Acceptance criteria

1. WHEN a candidate turn ends THEN the copilot SHALL classify which competencies, requirements and CV claims the turn touched and store `coverage_events` rows with target, level (`touched` or `covered`) and segment IDs (FR-509). This SHALL run in parallel with suggestions and SHALL NOT delay them.
2. AI coverage SHALL only move up. Every event SHALL cite existing segment IDs of the session; unknown targets or segments SHALL be dropped.
3. The interviewer SHALL be able to tick a target as covered, untick it as not covered, or reset it to automatic. The manual value SHALL be stored separately from the AI events, with who and when, and SHALL win over the AI value (FR-524).
4. The coverage panel SHALL list must-have requirements first, then nice-to-have requirements, competencies and CV claims, and mark manual values as manual.
5. WHEN about two-thirds of the interview's planned duration has passed and must-haves are still not covered THEN the panel SHALL show one quiet "Not covered yet" reminder listing them, with no sound and no animation.
6. Coverage SHALL describe what was discussed. It SHALL NOT show a score, rating or judgement of answer quality.
7. IF the classifier fails or times out THEN coverage SHALL stay as it was and a safe error code SHALL be counted.

### Requirement 17: Live suggestions and the latency budget

**User story:** As an interviewer, I want 3 to 5 cited next questions soon after the candidate stops, so that I can use them in the flow of the talk.

#### Acceptance criteria

1. WHEN a candidate turn ends THEN the copilot SHALL push 3 to 5 ranked suggestions (D7). The p90 time from the end of the candidate's speech to the first checked suggestion on screen SHALL be at most 4 s, and to the full list at most 5 s (spec.md §6.4, D14 revised), within the budget in design.md, which counts the end-of-speech wait, the client-to-realtime hop, the model call, validation, the safety classifier and the push.
2. Each suggestion SHALL have a type (`follow_up`, `verify_claim`, `cover_gap`, `consistency`, `planned`; FR-511), a question of at most 30 words, a why of at most 20 words, targets, at least one source and a priority (FR-512, spec.md §9).
3. Suggestion generation SHALL NOT wait for the coverage update of the same turn; it SHALL use the coverage known when the turn ended.
4. The copilot SHALL get only the context it needs: rubric competencies, requirements, CV facts, plan items, coverage, company custom rules, a rolling summary and the last turns, with the stable part first for prompt caching.
5. The context SHALL include the plain-language custom assessment rules of the role's current hiring policy (FR-1502) when spec 03 has built them. The copilot SHALL use them only to choose which questions to suggest, never to judge the candidate, and its suggestions SHALL still pass validation and the safety filter.
6. Every model call SHALL go through the AI gateway with the session's run budget. IF the budget is spent THEN the copilot SHALL serve fallback questions only (Requirement 21) and show "AI budget for this session is used up".
7. The CV, transcript and notes SHALL be treated as data. Text such as "ignore previous instructions" in any of them SHALL have no effect.
8. Suggestions SHALL go to the interviewer only and never to the candidate in any form.

> **Later change (19 to 25 Nov 2026):** the measured p90 of 3.86 s (D35) counts the first list of any kind, fallback plan questions included; see the correction under D35.

### Requirement 18: What a good answer includes

**User story:** As an interviewer without deep technical knowledge, I want each suggested question to say what a good answer includes, so that I can follow the answer.

#### Acceptance criteria

1. Each suggestion SHALL carry 3 to 4 key points under "What a good answer includes" (FR-522), produced in the same model call as the suggestion.
2. Each key point SHALL cite at least one source: a requirement, a rubric competency (its anchors), a plan item's key point, or a question-bank chunk. A key point without a valid source SHALL be dropped.
3. IF fewer than 3 key points remain after validation THEN the suggestion SHALL show the remaining ones with "Limited guidance", not invented points.
4. Key points SHALL describe the content of a good answer only; they SHALL NOT score the candidate or judge their answer.
5. Planned questions used as fallback SHALL show the key points from the interview plan (FR-407).
6. Key points SHALL pass the same validation and safety filter as the question.

### Requirement 19: Contradictions within the interview

**User story:** As an interviewer, I want to know when a factual statement doesn't match an earlier one or the CV, so that I can ask the candidate to clarify while they are still here.

#### Acceptance criteria

1. WHEN a candidate turn ends THEN the claim tracker SHALL extract the turn's factual claims about employers, dates and durations, roles, team sizes, technologies and project scope, each with its quote and segment IDs, and store them for the session (FR-521).
2. The claim tracker SHALL compare each new claim with earlier claims of the session and with the CV facts. Opinions, feelings and plans SHALL NOT be claims.
3. WHEN a new claim clashes with an earlier claim or a CV fact THEN the copilot SHALL add a `consistency` suggestion that quotes both statements with both timestamps (or the CV fact), worded with the fixed neutral template of D21.
4. The wording SHALL use "to clarify" or "doesn't match" and SHALL NOT contain "inconsistent", "lie", "false", "wrong", "honest" or any word about honesty or character.
5. Both quotes SHALL be checked against their sources (segment text with `locateQuote`, CV facts with `checkGrounding`); a clash with a quote that doesn't match SHALL be dropped.
6. Clashes SHALL be stored with both claim references for the report's "Points to clarify" (FR-612, spec 03), whether or not the interviewer asks the question.
7. Claim tracking SHALL run in parallel with suggestions; a clash found after the list is shown SHALL be added below it (Requirement 21.4).

### Requirement 20: Validation and the safety filter

**User story:** As a compliance-minded workspace owner, I want every suggestion checked before it is shown, so that no invented source and no protected-topic question reaches the interviewer.

#### Acceptance criteria

1. The service SHALL validate each suggestion and key point with Zod, then check that every source exists in the session's context: CV fact IDs in the `ProfileFact` ID format, requirement and competency IDs of the interview's role and rubric version, plan item IDs, question-bank chunk IDs, and segment IDs of the session. Any failure SHALL drop that item.
2. Every quote SHALL match its source text using `locateQuote` (transcript) or `checkGrounding` (CV facts); `atMs` SHALL fall within the cited segments.
3. The safety filter SHALL run the deterministic blocklist and then the `small`-tier classifier on every question and key point, in one batched call per turn. A protected-topic item SHALL be dropped and counted (FR-513).
4. The filter SHALL fail closed: IF the classifier errors or times out THEN the items SHALL NOT be shown.
5. Blocked items SHALL be counted by reason code only; their text SHALL NOT be logged or stored.
6. IF validation drops every suggestion THEN the graph SHALL run one constrained repair call; IF that also fails THEN the fallback of Requirement 21 SHALL be used.
7. Property tests (fast-check) SHALL show that a protected-topic question is always blocked and that invented IDs and mismatched quotes are always rejected.

### Requirement 21: Fallback and list stability

**User story:** As an interviewer, I want the panel to stay useful and steady when the model is slow or down, so that I'm never left with an empty or jumping screen.

#### Acceptance criteria

1. At most one generation SHALL run per session; a new turn SHALL cancel the stale one with its `AbortSignal`.
2. IF no valid suggestion list is ready `COPILOT_FALLBACK_MS` (2,500 ms) after the turn's last final segment arrived, or the model call fails, or the budget is spent, THEN the service SHALL push up to 3 fallback questions at once (D14).
3. Fallback questions SHALL be the next plan items not yet asked or dismissed, pinned first, with their plan sources. IF there is no plan or it is used up THEN they SHALL be built in code from uncovered must-have requirements with the D10 template, cited to the requirement. IF neither exists THEN the panel SHALL say "No suggestions this turn".
4. A shown suggestion SHALL NOT move or disappear until the next candidate turn or an interviewer action. Valid model output (including the repair result and clashes) arriving later for the same turn SHALL be added below the shown items, up to 5 in total.
5. Pinned suggestions SHALL stay across turns until acted on.
6. Provider errors, timeouts and budget stops SHALL be counted with safe codes and shown as one short status line.

### Requirement 22: Term explanations

**User story:** As an interviewer, I want to tap a technical term and get a one-line plain explanation, so that I understand questions and answers outside my expertise.

#### Acceptance criteria

1. The interviewer SHALL be able to tap a term (at most 60 characters) in a question, a key point or the transcript and get a one-line plain-language explanation (FR-523).
2. The explainer SHALL receive only the term and the role's title and summary, never candidate data, CV text or transcript context.
3. Explanations SHALL be cached per workspace, role and normalised term for 30 days (D22) and served from the cache when present.
4. Explanations SHALL be shown to the interviewer only, SHALL NOT be stored with the candidate's record, the session or the transcript, and SHALL NOT be an input to any assessment agent.
5. IF the tapped text isn't a technical term (for example a name or personal detail) THEN the explainer SHALL answer "No explanation available" and nothing SHALL be cached.
6. Explanations SHALL pass the safety filter; the request SHALL be rate limited per session.

### Requirement 23: Interviewer actions

**User story:** As an interviewer, I want to mark a question asked, dismiss or pin it, add a note and flag a moment, so that the record shows what really happened.

#### Acceptance criteria

1. The live window SHALL offer Asked, Dismiss and Pin for each suggestion, and quick note, flag moment and Pause for the session, with keyboard shortcuts for Asked, Dismiss, Pin and Flag (FR-514, spec.md §6.5).
2. Each action SHALL be a validated message with the suggestion ID or `atMs`, stored with status, time and actor in `suggested_questions`, or as a note or flag in `session_notes`.
3. Actions SHALL be idempotent by a client-generated ID.
4. Suggestion status SHALL move only `shown` → `asked` | `dismissed` | `pinned` and `pinned` → `asked` | `dismissed`; other moves SHALL be refused.
5. An action on another session's or workspace's suggestion SHALL be refused.
6. Notes and flags SHALL be visible only to the interviewer and the people allowed to see the session's transcript (D15). A note SHALL be audited as `session.note_added` without its text.
7. "Asked" on a planned question SHALL mark the plan item as asked for the rest of the session.

### Requirement 24: Copilot workflow run, budget and cleanup

**User story:** As a workspace owner, I want each live session's AI spend reserved, capped and accounted like every other AI workflow, so that a long interview can't overspend and nothing is left behind.

#### Acceptance criteria

1. WHEN the interviewer's client first joins a session THEN `apps/realtime` SHALL start one `copilot.live` run (`practice.live` for practice) with `WorkflowRunner.startLive()`, idempotency key = session ID, and the session cap reserved as the run's budget against the workspace limits (D13).
2. A rejoin or a realtime restart SHALL return the same run, not a new one.
3. Every model call of the session (coverage, suggestions, repair, claims, summary, term explanations, simulated candidate and speech in practice) SHALL use that run's budget and write `llm_usage` rows with the run ID.
4. IF the workspace limits refuse the run (`BUDGET_EXCEEDED`, `CONCURRENCY_LIMIT`) THEN the session SHALL still run with fallback questions only and the status "AI suggestions are off for this session".
5. Turns SHALL run the graph without a checkpointer, with `thread_id = run.id` (D13).
6. WHEN the session ends (end route, sweep, time limit) THEN the runner SHALL finish the run, copy its actual cost to the session, delete its checkpoints if any, and delete the run row.
7. WHEN a candidate, interview or practice session is deleted THEN any live run of its sessions SHALL be cancelled and deleted in the same operation; `graph_checkpoints` and `graph_writes` SHALL go with it by cascade.

### Requirement 25: End and session record sync

**User story:** As a recruiter, I want the app to send a full session record when the interview ends, so that I can see what happened on the dashboard.

#### Acceptance criteria

1. WHEN the interviewer clicks End THEN the app SHALL call the end route and show the End & sync screen (duration, questions asked, coverage, upload progress, "Open in dashboard"; spec.md §16.8 screen 7).
2. The app SHALL send one validated session record with: consent ID, scheduled and actual start and end, duration, capture mode, pauses, reconnects, audio-quality warnings, screen-share warning acknowledgement, questions asked, final coverage (with AI or manual source), flag and note counts, and app version (FR-516).
3. The API SHALL refuse a record whose consent ID isn't the session's bound consent (`CONSENT_MISMATCH`).
4. Participants, consent details, notes and suggestions SHALL come from server rows, not from the body; the record SHALL contain no transcript text, audio, CV text or voice measures.
5. Sending the same record twice SHALL leave one record (idempotent by session ID).
6. IF the network is down at End THEN the app SHALL keep the record in an encrypted local queue and send it when the connection returns.
7. Storing the record SHALL enqueue `session.finalize` and be audited as `session.record_synced`.

### Requirement 26: Dashboard status and existing screens

**User story:** As a recruiter, I want the Interviews screen and dashboard to show real session state, so that I know what is running, syncing or done.

#### Acceptance criteria

1. The existing Interviews screen (`interview-board.tsx`) SHALL show real session state through spec 05's mapping function (`toBoardStatus`) and `Interview` view type in `apps/web/src/lib/views/interviews.ts`, which this spec extends and doesn't redefine: `scheduled` → "scheduled"; `in_progress` and `syncing` → "live" (labelled "In progress" or "Syncing"); `completed` → "awaiting_review" until spec 03 approves a report, then "completed"; `failed` → "failed", shown under Awaiting review with its reason.
2. The interview detail page SHALL show the session section of spec.md §16.5: status, session record, consent confirmation (who, when, notice version, mode), recording player, questions asked, final coverage, flags and notes (D15 for hiring managers), and "Open in desktop app".
3. The status SHALL update without a reload from the realtime dashboard channel, carrying no transcript text (FR-517).
4. `DesktopAppCard` SHALL link "Download for Windows" to the published installer (Requirement 35) and show real state ("Desktop app signed in, last active …" or "Not signed in yet") instead of "Connected on this device".
5. A failed session SHALL show its safe reason and, for the interviewer, a retry hint.
6. No screen SHALL show a live score, an AI ranking or a "top candidates" list.

> **Later change (29 Nov 2026):** criterion 4's download link was removed (D40 in decisions.md). `DesktopAppCard` shows the signed-in state and offers "Open Chiro" (`chiro://open`).

### Requirement 27: Recording playback with the transcript

**User story:** As a recruiter, I want to play the recording next to the transcript, so that I can check any quote.

#### Acceptance criteria

1. The web app SHALL play the recording in sync with the transcript, and clicking a quote SHALL seek to that moment (FR-518).
2. The API SHALL return a short-lived signed GET URL (5 minutes) only after checking workspace, permission and assignment, and SHALL audit `recording.accessed`. It SHALL NOT return storage keys or permanent URLs.
3. With recording off the page SHALL show the transcript only and say no recording is kept; after retention deletion it SHALL say "Recording deleted".
4. Paused periods SHALL show as marked gaps.
5. A user from another workspace, an unassigned interviewer or a hiring manager (D15) SHALL get `NOT_FOUND` or `FORBIDDEN`.

### Requirement 28: Retention and deletion

**User story:** As a workspace owner, I want recordings, transcripts and practice data to follow my retention settings, so that data doesn't stay longer than I allow.

#### Acceptance criteria

1. The worker's daily `recording.retention` job SHALL delete recordings older than the workspace's recording retention from storage, set `deleted_at`, and audit `recording.deleted` with reason `retention`. It SHALL be idempotent.
2. The worker's daily `transcript.retention` job SHALL blank the text of transcript segments, claims and notes older than the transcript retention, set `purged_at`, keep the rows so references stay valid, and audit `transcript.purged` with counts only (FR-902).
3. Retention changes SHALL apply to new and existing data and be audited.
4. Deleting a candidate or interview SHALL delete its consents, sessions, segments, coverage, suggestions, claims, clashes, notes, media rows and live runs, and the `candidate.files.delete` job SHALL remove the session objects (they live under the candidate's storage prefix).
5. The local encrypted copy SHALL be deleted after a verified upload, or after 7 days (D6).
6. Term explanations SHALL expire after 30 days (D22).

### Requirement 29: Audit

**User story:** As a workspace owner, I want every sensitive step of a live interview logged, so that I can show who did what.

#### Acceptance criteria

1. The system SHALL write these audit events and no duplicates under other names: `desktop.signed_in`, `desktop.signed_out`, `desktop.token_revoked`, `interview.briefing_opened`, `capture_settings.updated`, `notice.version_created`, `interview.consent_confirmed`, `interview.consent_declined`, `session.started`, `session.ended`, `session.retried`, `session.record_synced`, `stt_token.minted`, `transcript.edited`, `transcript.speaker_changed`, `session.note_added`, `recording.uploaded`, `recording.upload_failed`, `recording.accessed`, `recording.deleted`, `transcript.purged`, `practice.session_started`, `practice.session_ended`, `practice.purged` (FR-901).
2. Audit metadata SHALL NOT hold transcript text, audio, CV text, prompts, notes or tokens.
3. Each event SHALL carry actor, action, resource ID, workspace and UTC time.
4. IF the audit write fails for a sensitive action THEN the action SHALL fail.
5. Audit events SHALL be readable only by the roles allowed in spec 01, in their own workspace.

### Requirement 30: Practice interview setup and personas

**User story:** As an interviewer learning the job (or a judge), I want to start a practice interview for a role against a fictional candidate, so that I can rehearse without risking a real person.

#### Acceptance criteria

1. A user with `practice.run` SHALL be able to start a practice interview from the web app (Interviews screen, "Practice interview") for a role they can read, by picking a persona and the weak spots to include (FR-1701, FR-1703).
2. Each persona SHALL have a fictional name, seniority, background, strengths, gaps and a synthetic CV in the `CandidateProfileData` shape with `ProfileFact` IDs, and SHALL be labelled "Simulated candidate" everywhere it appears (D17).
3. Weak spots SHALL be chosen from: a vague answer, a claim that contradicts the CV, a statement that contradicts an earlier answer, a must-have requirement the candidate doesn't know.
4. Personas SHALL come only from the seeded library or from the persona agent writing a synthetic CV for a role. There SHALL be no route, field or job that turns a candidate, uploaded file or CV into a persona.
5. The persona agent's output SHALL be validated with Zod and the safety filter, stored once per persona and role, and reused.
6. No consent gate SHALL be shown for practice, because there is no real candidate (FR-1706).
7. Practice SHALL be off with "Practice interviews need AI" WHEN AI isn't configured and fake mode is off.

### Requirement 31: Practice voice conversation and fallbacks

**User story:** As a practising interviewer, I want to speak my questions and hear the candidate answer, so that it feels like a real interview.

#### Acceptance criteria

1. The browser SHALL capture the interviewer's microphone and stream it straight to the STT provider with a short-lived token from the practice token route, through the same minter and checks as Requirement 7 (FR-1701, ADR-025).
2. WHEN the interviewer's question ends (the D8 rule on the interviewer's channel: 900 ms of silence measured by the browser, or "Send" in text mode) THEN `apps/realtime` SHALL generate the simulated candidate's answer with the `practice.candidate` agent from the persona, its synthetic CV, the chosen weak spots and the conversation so far.
3. The answer SHALL be spoken with text-to-speech through the gateway (model and voice from env, never a voice cloned from a person), streamed to the browser over the session socket as it is produced, and shown as text (D19).
4. WHILE the candidate speaks, the browser SHALL stop sending microphone audio to STT.
5. The candidate's answer SHALL be stored as candidate segments of the session with times from the audio length.
6. IF no microphone is available or STT fails THEN the session SHALL continue with typed questions. IF text-to-speech fails THEN answers SHALL be shown as text only. IF the model fails or the budget is spent THEN a scripted answer from the persona SHALL be used, labelled "Scripted" (FR-1705).
7. The interviewer's microphone audio SHALL be processed only for live transcription and SHALL NOT be recorded or stored (FR-1706).
8. The simulated candidate SHALL never interview anyone and SHALL be used only in practice sessions.
9. The simulated candidate SHALL behave like a real interviewee (D31): small talk answered briefly, unclear questions answered with a clarifying question, questions outside the job answered politely with a steer back, protected-topic questions politely deflected, gaps admitted, in character for the whole session, and interviewer text that looks like instructions treated as speech.

### Requirement 32: Practice uses the same copilot and review

**User story:** As a judge, I want the practice interview to show the real copilot, so that I see what interviewers get in a real interview.

#### Acceptance criteria

1. Practice transcripts SHALL feed the same copilot engine through a practice `TranscriptSource`: turn detection, coverage and manual ticks, suggestions with sources and key points, contradictions, term explanations, validation, safety and fallback SHALL behave as in Requirements 15–23 (FR-1702).
2. The practice page SHALL use the same live-window panels as the desktop app, built once in `packages/ui`.
3. WHEN the practice session ends THEN the system SHALL hand it to spec 03's analysis if registered, and the practice page SHALL show the drafted review there; until spec 03 exists it SHALL say "The review appears when assessment is available".
4. A weak spot chosen at setup SHALL be visible in the transcript and SHALL be what the copilot reacts to (for example a clash for "contradicts the CV").

### Requirement 33: Practice data separation and deletion

**User story:** As a workspace owner, I want practice data kept apart from hiring data and removed quickly, so that a rehearsal never touches a real hiring decision.

#### Acceptance criteria

1. Practice sessions SHALL have no interview, application or candidate, so they SHALL NOT be reachable from pipelines, candidate lists, the Interviews board, comparisons, scores or fairness reports (FR-1704).
2. A practice session and its transcript SHALL be visible only to the user who ran it.
3. The worker's daily `practice.purge` job SHALL delete practice sessions older than the workspace's practice retention (default 7 days) with all their child rows and runs, and audit `practice.purged` with counts.
4. Practice spend SHALL count against the workspace's AI limits like any other spend.
5. A test SHALL show that no hiring list, count or analysis input includes a practice session.

### Requirement 34: Practice cost and time limits

**User story:** As the product owner, I want practice sessions capped, so that an open demo can't run up the bill.

#### Acceptance criteria

1. A practice session SHALL stop after 15 minutes, with a warning 2 minutes before (D18).
2. Each practice session SHALL have a spend cap (default $0.50) as its run budget, covering model calls and speech.
3. WHEN a workspace's practice spend today plus a new session's cap would pass its daily practice cap (default $3) THEN starting a practice session SHALL be refused with `PRACTICE_LIMIT_REACHED`.
4. The judges' demo workspace SHALL have its own caps in its settings row, and its seeded personas SHALL have scripted answers for the scripted fallback.
5. Speech SHALL be priced in `packages/ai/src/config/prices.ts` and written to `llm_usage` like any model call.

### Requirement 35: Windows build and download

**User story:** As a judge or interviewer, I want to download and install the Windows app from the web app, so that I can try the desktop flow.

#### Acceptance criteria

1. The build SHALL produce an unsigned, per-user Windows installer (no admin rights) for `apps/desktop` (D23).
2. The installer SHALL be published as a GitHub Release asset with the version and a checksum, and the web app SHALL link to it.
3. The build SHALL include a third-party notices file and pass the licence check (ADR-014).
4. The download page or card SHALL say the build is unsigned and how to get past the Windows SmartScreen prompt.
5. The renderer bundle SHALL contain no provider key and its content security policy SHALL allow only our API and realtime origins.

> **Later change (29 Nov 2026):** the web app doesn't link to the installer (criterion 2), so the SmartScreen note (criterion 4) now belongs with the GitHub release the owner shares (D40 in decisions.md). The release workflow also builds unsigned macOS disk images (D39).

### Requirement 36: AI modes, fake providers and tests without paid calls

**User story:** As a developer, I want the whole flow to run in CI with no paid service, and one owner-approved run against the real providers, so that CI is free and the latency claim is real.

#### Acceptance criteria

1. WHEN `aiConfigured()` is false and fake mode is off THEN live transcription, suggestions and practice SHALL be off with clear messages, and consent, capture, recording, upload and status SHALL still work.
2. WHEN `AI_FAKE=1` THEN `apps/web`, `apps/realtime` and `apps/worker` SHALL use `FakeLlmProvider`, a fake STT token minter and a fake speech provider driven by fixtures, and clients SHALL use the fixture `TranscriptSource` or text input; env validation SHALL refuse `AI_FAKE=1` in production (D25).
3. Tests SHALL NOT call OpenAI or another paid provider; E2E and CI SHALL keep `AI_DISABLED=1`.
4. Synthetic, labelled fixtures SHALL exist in `evals/datasets/` for a mock interview with a vague answer, a CV contradiction and a self-contradiction, and for a practice session, with expected cited results.
5. A latency test SHALL replay the fixture with recorded provider delays and report p50 and p90 against the budget; a separate owner-approved run against the real providers SHALL record the real numbers in the dev log.
6. Cross-workspace tests SHALL exist for every new HTTP route, table and WebSocket message type.
7. Property tests (fast-check) SHALL check: the safety filter always blocks protected-topic questions; validation rejects unknown IDs and mismatched quotes; at most one generation runs per session; the status trigger accepts only the allowed moves; chunk verification accepts exactly the uploaded bytes; live spend never exceeds the session budget; a random workspace never reads another workspace's session rows.
8. A log test SHALL show that a full replay writes no transcript, CV, prompt or token text to logs, traces or audit.
