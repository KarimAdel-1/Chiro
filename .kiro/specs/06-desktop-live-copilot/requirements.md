# Requirements: Desktop App & Live Copilot (Phase 3)

## Introduction

This spec covers module M5 (desktop interview app: briefing, capture, recording, live copilot, session sync), the Phase 3 parts of M9 (candidate notice and consent, retention, audit) and roadmap Phase 3 of `docs/product/spec.md` §12. It adds `apps/desktop` (Electron, Windows first), fills in `apps/realtime` (transcript ingest, turn detection, copilot graph, push to the desktop), and adds the web API and dashboard pieces that receive the session: STT token, upload, session record, live status, recording playback.

The interviewer's app is a thin client. Candidates, rubrics, reports and comparison stay in the web app. The copilot is shown to the interviewer only.

Sources of truth:

- #[[file:docs/product/spec.md]] (§4 D, §5 M5 and M9, §6, §8 Live, §9, §10, §11, §13, §16.8)
- #[[file:docs/product/agents.md]] (the live copilot agent)
- #[[file:docs/architecture/decisions.md]] (ADR-004, 006, 007, 009, 012, 013, 020)
- #[[file:.kiro/steering/architecture.md]] (AI gateway rules, request pipeline, worker rules)
- #[[file:.kiro/steering/ai-sdk.md]] (OpenAI realtime client-secret call; exact SDK usage)
- #[[file:.kiro/steering/safety-and-privacy.md]] (consent, prohibited inferences, data handling)
- #[[file:.kiro/steering/ui.md]] (connect the existing screens; don't redesign them)
- #[[file:.kiro/specs/02-ai-engine/requirements.md]] (gateway, agent registry, WorkflowRunner, safety filter, budgets)
- #[[file:.kiro/specs/04-roles-and-candidates/requirements.md]] (format model; roles, requirements, CV facts)

**Exit gate (spec.md §12, Phase 3):** a live mock interview produces cited suggestions within the latency target; the recording and the session details appear on the dashboard afterwards.

## Dependencies

- **Spec 05 (interview prep), written in parallel.** This spec uses its entities by name and does not define them: `interviews` (status, `rubric_version_id`, `round_type`, `scheduled_at`, `consent_status`, `consent_confirmed_by/at`), `interview_participants` (interviewer assignment, candidate, `channel/speaker_id`) and `interview_plans` (planned questions with sources, edited by the interviewer). If spec 05 names or shapes them differently, this spec follows spec 05 and the differences are fixed in the task that first touches them.
- **Spec 01 (foundation):** auth (Better Auth behind `AuthService`), workspaces, RBAC and `withApi`, audit events, RLS and tenant-scoped repositories, `packages/storage` (private S3, signed URLs, workspace key scoping), pg-boss worker, email outbox, `apps/realtime` skeleton and its session auth.
- **Spec 02 (AI engine):** AI gateway and model router, budgets and `llm_usage` ledger, agent registry, prompt registry, tool registry with `Scope`, `WorkflowRunner` with Postgres checkpoints, safety layer (deterministic blocklist and classifier), tracing, evaluation harness, fake providers.
- **Spec 04 (roles and candidates):** `job_roles`, `requirements`, rubric versions and `competencies`, `candidate_profiles` with facts and source spans. The briefing and the copilot read these; they do not change them.
- **Spec 03 (assessment agents)** consumes this spec's output (transcript, recording, session record). Nothing here depends on spec 03.

## Out of scope

- Batch re-transcription of the uploaded recording and all post-interview assessment (answer review, ratings, score, report): spec 03. Until then the live transcript is the stored transcript.
- macOS build, auto-update, signed installers, IT deployment packages (FR-519, P1). Unsigned Windows builds are enough for this phase.
- Browser-capture fallback (M13, P1) and meeting bots or platform integrations (M12, P2).
- Multiple interviewers in one session and time-budget hints (FR-520, P1).
- Manual upload of recordings made outside the app (M10, P1).
- Voice, tone, pace, pause, emotion or accent analysis of any kind. The audio is transcribed and recorded; nothing else is derived from it.
- Any AI action on the pipeline: the copilot never changes a stage, shortlists, rejects or ranks.

## Decisions recorded in this spec

- **D1. Desktop sign-in.** The app signs in through the system browser with a one-time code returned to the app by a custom protocol (`kivra://auth`) and exchanged for a session using PKCE. The app stores only a revocable desktop session token, in the OS credential store. _Pending product-owner confirmation._
- **D2. Who can run a session.** Only a member assigned to the interview as interviewer can open its briefing, start capture and mint an STT token. Owners and recruiters who are not assigned cannot. This follows spec.md §2 ("interviewers see only assigned interviews"). _Pending product-owner confirmation._
- **D3. Consent mode default.** A new workspace defaults to **explicit agreement** (the safer setting); the owner can switch to **notice only**. Spec.md §14 item 10 leaves the regional default and the notice wording to legal review; this spec ships placeholder wording marked "not legal advice". _Pending product-owner confirmation._
- **D4. Recording on by default.** Recording is on by default, with a workspace setting to turn it off (transcript only, FR-902). The default retention is 90 days for recordings. Spec.md §14 item 6 leaves this open. _Pending product-owner confirmation._
- **D5. Recording format.** One track per channel, Opus in WebM, chunked in 5 MB-or-10 s parts, each with a SHA-256; the whole file has a SHA-256 manifest. Format and chunk size are configuration, not product choices.
- **D6. Local encryption.** Chunks are encrypted at rest with AES-256-GCM; the key is generated per session and held in the OS credential store (Electron `safeStorage`), never written next to the data. The key is deleted with the local copy.
- **D7. Suggestions per turn.** Show 3 to 5 suggestions after each candidate turn (spec.md §4 D.6), ranked by priority, never more than 5 on screen. _Pending product-owner confirmation._
- **D8. Turn end.** A candidate turn ends after 1.2 s of silence on the candidate channel, or on a speaker switch, whichever is first. The 1.2 s is a starting value to be tuned in the spike. It is a segmentation rule on transcript timing only; silence length is never stored as a signal about the candidate.
- **D9. Screen-share protection.** The copilot window uses Electron content protection (`setContentProtection(true)`). Where the OS does not support it, or the spike shows it fails, the app shows a warning before capture and the interviewer must acknowledge it. Hiding is allowed only because the consent gate has passed (steering: safety-and-privacy).
- **D10. Missing assignment or plan.** If the interview has no plan (spec 05 not run), the briefing says "No plan yet" and the copilot still works from requirements and CV claims; it does not block the start. _Pending product-owner confirmation._
- **D11. Long silence on End.** The app asks "End the interview?" after 5 minutes of no speech on both channels (spec.md §4 D.7 says "long silence" without a number). _Pending product-owner confirmation._
- **D12. Fallback fixture.** A recorded synthetic transcript fixture (labelled synthetic) can be played into live mode as a `TranscriptSource` for the demo and for tests (spec.md §13). It is available only in development and demo builds, never in a production workspace.

## Requirements

### Requirement 1: Desktop sign-in through the browser

**User story:** As an interviewer, I want to sign in to the desktop app with my existing Kivra account, so that I don't keep a second password and the app only does what my account may do.

#### Acceptance criteria

1. WHEN the interviewer clicks "Sign in" in the desktop app THEN the app SHALL open the system browser at the web app's desktop sign-in page with a PKCE code challenge and a random `state`, and SHALL NOT show any password field of its own (FR-501, D1).
2. WHEN the interviewer finishes signing in in the browser THEN the web app SHALL redirect to `kivra://auth` with a one-time code and the same `state`; the app SHALL verify the `state` and exchange the code plus the PKCE verifier for a desktop session token.
3. The one-time code SHALL expire after 60 seconds and SHALL work once; a reused, expired or mismatched code SHALL be refused with a typed error and no token.
4. The desktop session token SHALL be revocable, tied to one user and one workspace membership, and stored only in the OS credential store (Electron `safeStorage`). It SHALL NOT be written to logs, local files in clear text or the renderer's storage.
5. Every API and WebSocket call from the app SHALL authenticate with that token and SHALL pass the same checks as a browser session: membership, role, resource assignment, Zod validation and tenant scope (steering: architecture).
6. WHEN the user signs out, the membership is removed, or the token is revoked THEN the next call SHALL fail with 401 and the app SHALL return to the sign-in screen. IF a capture is running at that moment THEN it SHALL keep recording locally, SHALL stop live transcription and suggestions, and SHALL tell the interviewer why.
7. Sign-in, sign-out and token revocation SHALL be audited (`desktop.signed_in`, `desktop.signed_out`, `desktop.token_revoked`) with the app version and no personal content.

### Requirement 2: Today's interviews

**User story:** As an interviewer, I want to see the interviews assigned to me for today, so that I can pick the right one without searching the web app.

#### Acceptance criteria

1. WHEN the interviewer opens the app after signing in THEN the app SHALL list the interviews assigned to them as interviewer that are scheduled for today in their time zone, ordered by time, with candidate name, role title, round type, time and status (FR-501).
2. The list SHALL NOT include interviews where the user is not an assigned interviewer, even if their role could see them in the web app (D2). Another workspace's interview IDs SHALL return 404.
3. The list SHALL show a "Show all upcoming" toggle for the next 7 days; it SHALL still show only assigned interviews.
4. The list SHALL show interviews whose status is `scheduled` or `in_progress`; an `in_progress` interview started on another device SHALL be marked "In progress elsewhere" and SHALL NOT be startable.
5. WHEN there are none THEN the app SHALL show the empty state "No interviews assigned for today", not an error.
6. The endpoint SHALL be built with `withApi`, return only the fields the list needs (no CV text, no plan, no storage keys), and be in the tenant-isolation suite.

### Requirement 3: Interviewer-only briefing

**User story:** As an interviewer, I want a short briefing before I start, so that I know the candidate, the role and what to probe.

#### Acceptance criteria

1. WHEN the interviewer opens an assigned interview THEN the app SHALL show the briefing (FR-502): candidate summary from the parsed CV profile, the role and its must-have requirements, the interview plan (planned questions with their sources), and follow-ups carried over from earlier rounds.
2. The briefing SHALL be read from the interview, profile and plan data of spec 04 and spec 05 and SHALL NOT change them. Plan edits (pin, remove, reorder) stay in the web app.
3. Every CV fact and plan item in the briefing SHALL show its source (CV span, requirement, or previous report) and SHALL open it on click.
4. IF the interview has no plan THEN the briefing SHALL say "No plan yet" and the start button SHALL stay enabled (D10).
5. The briefing endpoint SHALL return data only to an assigned interviewer. Recruiters, owners and hiring managers SHALL get 403 from it (D2). The briefing SHALL be rendered only in the desktop app window and SHALL NOT be sent to the realtime service, the STT provider or any log.
6. The briefing SHALL show no score, no rating, no ranking and no recommendation about the candidate. AI-written text in it SHALL be labelled as AI-generated.
7. Opening a briefing SHALL be audited (`interview.briefing_opened`) with the interview ID and no content.

### Requirement 4: Short-lived STT token (`POST /stt-token`)

**User story:** As a security-minded workspace owner, I want the app to get a speech-to-text credential only for a consented, authorised session and only for a few minutes, so that no long-lived provider key ever sits on an interviewer's computer and no audio passes through our servers.

#### Acceptance criteria

1. WHEN the app calls `POST /stt-token` THEN the API SHALL authenticate the desktop token, then verify in this order: the user is an assigned interviewer of the interview; the interview belongs to the user's workspace; the interview's consent record exists and is complete under the workspace's consent mode (Requirement 8); the session is not ended; the workspace is within its minute quota and session duration limit. IF any check fails THEN the API SHALL return a typed error (401, 403, 404, 409 or 429) and SHALL NOT call the provider (ADR-009, ADR-020).
2. The API SHALL mint the token with `client.realtime.clientSecrets.create({ expires_after, session })` as written in `.kiro/steering/ai-sdk.md`, with a transcription-only session configuration. It SHALL NOT pass any prompt, CV text, candidate name or other candidate content to the provider in the session configuration.
3. The token SHALL expire within 10 minutes, SHALL be usable for one STT connection, and SHALL NOT be stored by the API beyond the response. The app SHALL ask for a new token before expiry and on each reconnect.
4. The API SHALL return one token per channel: two for video-call mode (microphone and system audio) and one for in-person mode.
5. The provider's long-lived API key SHALL exist only in the API's environment. It SHALL NOT appear in any response, the desktop bundle, the renderer, logs or error messages. A CI check SHALL fail the build if the key's name or a key-shaped string appears in `apps/desktop`.
6. Audio SHALL go from the app directly to the STT provider and, for the recording, to private storage with signed URLs. It SHALL NOT pass through `apps/web`, `apps/realtime` or `apps/worker` on the live path (ADR-009). Only transcript segments go to `apps/realtime`.
7. The token request SHALL be rate limited per user and per interview, and SHALL be audited (`stt_token.minted`) with the interview ID, channel count and expiry; the token value SHALL NOT be logged.
8. IF the provider is down, over quota or returns an error THEN the API SHALL return a typed `stt_unavailable` error. The app SHALL then tell the interviewer that live transcript and suggestions are off, and SHALL keep the recording path available (Requirement 9).
9. The workspace minute quota and the per-session maximum duration SHALL be checked on each token request, so a long session needs a valid new token every few minutes and stops when a limit is reached (spec.md §11, cost controls).
10. No `any`, no provider-specific types and no raw SDK calls outside the speech-to-text adapter in `packages/ai`; the route uses the adapter (steering: architecture, ADR-006).

### Requirement 5: Capture modes

**User story:** As an interviewer, I want to capture a video call or an in-room talk with the same app, so that I can use any meeting tool and no bot joins the call.

#### Acceptance criteria

1. The app SHALL offer two capture modes: **video call** and **in person** (FR-503). The interviewer SHALL choose one before the audio check, and SHALL NOT be able to change it after capture starts.
2. In video call mode the app SHALL capture the system audio (Windows loopback) as the remote side and the microphone as the interviewer, as two separate channels. It SHALL work with any meeting app and SHALL NOT join, control or read the meeting.
3. In video call mode the app SHALL label the system channel `candidate` by default. IF several remote people speak on it THEN diarization on that channel SHALL separate them, and the interviewer SHALL confirm which speaker is the candidate.
4. In person mode the app SHALL capture the microphone only, SHALL use provider diarization to separate speakers, and SHALL ask the interviewer to confirm with one click which speaker is the candidate. Until it is confirmed, suggestions SHALL NOT start.
5. IF the diarization labels are not good enough THEN the interviewer SHALL be able to fix a speaker's assignment in the live transcript (FR-508), and the fix SHALL apply to later segments.
6. The app SHALL apply echo cancellation to the microphone. The app SHALL NOT record or transcribe any other application's window, camera or screen.
7. The app SHALL NOT compute voice features, voice prints or emotion from the audio (steering: safety-and-privacy).

### Requirement 6: Audio check

**User story:** As an interviewer, I want to check that sound works before I start, so that I don't lose the first minutes of an interview.

#### Acceptance criteria

1. BEFORE capture can start, the app SHALL run an audio check that shows a live level for each channel in use and asks the interviewer to speak (and, in video call mode, to play a sound on the call) (FR-503).
2. The check SHALL pass for a channel only WHEN the level shows signal above a configured floor for 2 seconds. A failed channel SHALL show what to do (choose another device, unmute, check the call volume).
3. The app SHALL let the interviewer pick the microphone and, in video call mode, confirm the system output. The choice SHALL be remembered per computer.
4. In video call mode the check SHALL recommend headphones, to avoid echo.
5. The Start button SHALL stay disabled until every required channel has passed, the consent gate has passed (Requirement 8) and the screen-share warning, if any, is acknowledged (Requirement 7).
6. The check SHALL NOT record, store or send the test audio.

### Requirement 7: Compact always-on-top window excluded from capture

**User story:** As an interviewer, I want a small panel beside the call that the candidate cannot see in a screen share, so that I can read it without disturbing the talk.

#### Acceptance criteria

1. The app SHALL offer a normal window and a compact single-column mode with the transcript, suggestions and coverage. The compact mode SHALL be able to stay always on top (FR-515, spec.md §6.5).
2. The app SHALL turn on Electron content protection for the copilot window, so that it is excluded from screen capture and sharing where the OS supports it (D9).
3. IF the OS does not support it, or a startup self-check shows the protection is not active, THEN the app SHALL show a clear warning before capture ("This window may be visible when you share your screen") and SHALL require the interviewer to acknowledge it. The warning and the acknowledgement SHALL be stored in the session record.
4. The window SHALL be hidden from the screen only AFTER the consent gate has passed. Before consent, protection MAY be on, but the app SHALL NOT start capture (steering: safety-and-privacy).
5. The compact mode SHALL be keyboard-operable and SHALL meet WCAG 2.2 AA for focus, contrast and text size; no meaning SHALL be carried by color alone (spec.md §11).
6. The panel SHALL NOT flash or animate for attention, and SHALL show no score, rating or ranking.

### Requirement 8: Consent gate

**User story:** As a workspace owner, I want capture to be impossible until the interviewer confirms the candidate was told, and that confirmation to be logged, so that we can show we met the notice duty.

#### Acceptance criteria

1. WHEN the interviewer is ready to start THEN the app SHALL show the workspace's read-aloud script and the notice text, and the confirmation control according to the workspace's consent mode (FR-504, FR-906, ADR-020):
   - **notice only:** one control, "I told the candidate";
   - **explicit agreement:** one control, "The candidate agreed", shown with the script asking for agreement.
2. The notice SHALL say that the interview is recorded, transcribed and AI-assisted, and that people make all decisions (steering: safety-and-privacy). The default wording SHALL be a placeholder labelled "not legal advice"; the workspace may edit it in settings (D3).
3. Capture, the STT token and the WebSocket session SHALL be refused until the consent record exists. The refusal SHALL be enforced on the server (Requirement 4, Requirement 11), not only in the app (FR-907).
4. The API SHALL store the consent record on the interview: confirmed by (user), confirmed at (server time, UTC), notice version, consent mode, and the session ID. The client's clock SHALL NOT be trusted.
5. The consent record SHALL be append-only. A new confirmation for a new session SHALL add a record and SHALL NOT overwrite the old one. If the workspace changes its notice or mode, the new version SHALL apply only to later sessions.
6. WHEN the workspace turns recording off THEN the notice SHALL say so ("transcribed, not recorded"), and the record SHALL include `recording_enabled = false`.
7. The interviewer who confirms SHALL be the assigned interviewer signed in on that device. Another user SHALL NOT be able to confirm for them.
8. Confirmation SHALL be audited (`interview.consent_confirmed`) with who, when, notice version and consent mode, and no candidate content (FR-901).
9. IF the interviewer declines or the candidate declines under explicit agreement THEN the app SHALL offer "Don't record" and SHALL NOT start capture. The decision SHALL be audited as `interview.consent_declined`, and the interview SHALL stay available for a manual interview without capture.
10. The consent screen SHALL be the same in the compact and normal modes and SHALL NOT be skippable by a keyboard shortcut or a setting.

### Requirement 9: Local encrypted recording and resumable upload

**User story:** As an interviewer, I want the whole interview saved safely on my computer and then uploaded, so that a crash or a bad network does not lose it and no unencrypted copy stays on my machine.

#### Acceptance criteria

1. WHEN capture starts and the workspace has recording on THEN the app SHALL write one local track per channel in the configured format (D5) in the app's own data folder (FR-505).
2. Each chunk SHALL be encrypted at rest with AES-256-GCM before it is written, with a per-session key held in the OS credential store (D6). The key SHALL NOT be stored next to the data and SHALL NOT be logged.
3. The app SHALL compute a SHA-256 for each chunk and keep a per-session manifest (channel, chunk index, byte size, checksum, upload state, pause marks).
4. The app SHALL upload chunks during and after the session to private storage with short-lived signed URLs obtained from the API after authorisation. The upload SHALL be resumable: after an interruption it SHALL continue from the first chunk not confirmed, and re-sending a chunk SHALL be idempotent.
5. The API SHALL verify each chunk's checksum, SHALL create a `media_assets` row per channel, and SHALL set `upload_status` to `uploading`, `complete` or `failed`. The storage key SHALL be scoped to the workspace and SHALL NOT be returned to the app or the browser.
6. WHEN all chunks of a channel are stored THEN the API SHALL verify the whole-file checksum against the manifest. ONLY after a match SHALL it confirm the upload to the app.
7. WHEN the server has confirmed the upload for every channel THEN the app SHALL delete the local encrypted files and the session key. A checksum mismatch SHALL keep the local copy, retry the affected chunks and show the interviewer a status (FR-505).
8. IF the workspace has recording off THEN the app SHALL NOT write audio to disk and SHALL NOT upload any audio. Live transcription SHALL still run, and the app SHALL show "Transcript only" (FR-902).
9. IF the disk has too little free space THEN the app SHALL warn before capture, and during capture SHALL warn the interviewer and keep the transcript going.
10. IF the app closes unexpectedly THEN on next start it SHALL find the unfinished session, SHALL offer to resume the upload, and SHALL NOT delete local files until the server confirms them.
11. Uploads SHALL be audited at the session level (`recording.uploaded`, `recording.failed`) without content, and access to the recording SHALL be audited (FR-901).
12. A recording the user can't upload within the workspace's retention window SHALL be deleted locally and the session marked `failed` with a safe reason; the transcript SHALL remain.

### Requirement 10: Pause, resume and network drops

**User story:** As an interviewer, I want to pause the recording for a private moment, and I want a bad connection not to stop the interview, so that I stay in control and nothing is lost.

#### Acceptance criteria

1. The app SHALL offer Pause and Resume (FR-506). WHILE paused the app SHALL NOT record, SHALL NOT send audio to the STT provider and SHALL NOT generate suggestions, and it SHALL show a clear "Paused" state that does not rely on color alone.
2. Each pause and resume SHALL be stored as a session event (`paused`, `resumed`) with `at_ms`, and the paused period SHALL appear as a gap in the timeline and the recording's pause marks.
3. The app SHALL NOT start or end a session as a side effect of pausing. Ending while paused SHALL work.
4. WHEN the network drops THEN the app SHALL keep recording locally, SHALL show that live suggestions are paused, SHALL record a `disconnected` event, and SHALL reconnect with backoff, asking for a new STT token when needed (FR-507).
5. WHEN the connection returns THEN the app SHALL record a `reconnected` event, SHALL send the transcript segments that it still holds, and SHALL continue the upload from where it stopped, with no action from the interviewer.
6. IF live transcription cannot be restored THEN the recording SHALL still be complete and uploaded, and the transcript gap SHALL be marked in the timeline, to be filled by the batch transcript in spec 03.
7. IF capture itself stops (device removed, driver error, permission lost, disk full) THEN the app SHALL warn the interviewer at once with a sound-free, visible alert, SHALL record a `quality_warning` event with a safe code, and SHALL offer to restart capture. The time lost SHALL be recorded.
8. A session SHALL stop at the workspace's maximum duration with a warning 5 minutes before.

### Requirement 11: Realtime ingest and transcript store

**User story:** As an interviewer, I want my live transcript to arrive safely and be saved, so that suggestions use it and nothing is lost if my network drops.

#### Acceptance criteria

1. WHEN the app opens the WebSocket to `apps/realtime` THEN the service SHALL authenticate the desktop token, verify the user is an assigned interviewer of the session's interview, verify the session belongs to the user's workspace, and verify consent is complete, before it accepts any message. IF a check fails THEN it SHALL close the socket with a typed code (deny by default, FR-508).
2. Every message SHALL be parsed with a Zod schema. A malformed, oversized or unknown message SHALL be dropped, counted, and answered with a typed error. It SHALL NOT crash the session.
3. The service SHALL accept only final transcript segments (`seq`, `startMs`, `endMs`, `speaker`, `text`, `confidence`). Partial segments stay in the app.
4. The service SHALL store each final segment in `transcript_segments` with the session's `workspace_id`, through a tenant-scoped repository, and SHALL ignore a duplicate `seq` (idempotent). Segments sent after a reconnect SHALL fill gaps in order.
5. WHEN the interviewer corrects a speaker label or text THEN the service SHALL store the change with `edited_by`, SHALL audit it (`transcript.edited`) without content, and SHALL use the corrected text from then on (FR-508).
6. The service SHALL NOT log segment text, CV text or prompts. Session close SHALL flush pending segments before the status changes.
7. A WebSocket reconnect within 2 minutes SHALL resume the same session state (last `seq`, coverage, suggestions). Another workspace's session ID SHALL be refused, and this SHALL be in the tenant-isolation suite.

### Requirement 12: Turn detector

**User story:** As an interviewer, I want suggestions only after the candidate has finished an answer, so that I am not interrupted by half-thoughts.

#### Acceptance criteria

1. The service SHALL treat a candidate turn as finished WHEN the speaker switches from the candidate to the interviewer, OR the candidate has been silent for a configured gap (default 1.5 s) after a final segment.
2. The detector SHALL use speaker labels and segment timing from the transcript only. It SHALL NOT use audio features (tone, pace, pauses as a judgement of the person) (steering: safety).
3. Very short turns (under a configured word count, default 4) SHALL NOT trigger a generation.
4. The detector SHALL be a pure function over segments and a clock, so it can be tested with fixtures.

### Requirement 13: Coverage tracking

**User story:** As an interviewer, I want to see which requirements and competencies I have covered, so that I can spend the remaining time well.

#### Acceptance criteria

1. WHEN a candidate turn finishes THEN the copilot SHALL classify which competencies, requirements and CV claims the turn touched and how strongly, and store a `coverage_events` row with `target_type`, `target_id`, `level` and `segment_ids` (FR-509).
2. Each target SHALL be shown as `not_covered`, `touched` or `covered`. A target SHALL NOT go back to a lower level.
3. Every coverage event SHALL reference existing segment IDs. An event with an unknown target or segment ID SHALL be rejected.
4. IF the classifier fails or times out THEN coverage SHALL stay as it was and the service SHALL record a safe error code.
5. Coverage SHALL describe what was discussed. It SHALL NOT show a score, a rating or a judgement of answer quality (spec.md §6.5).
6. The interviewer SHALL be able to set a target's coverage by hand; the manual value SHALL be stored with `set_by` and shown as manual.

### Requirement 14: Suggestions within the latency target

**User story:** As an interviewer, I want 3 to 5 cited next questions soon after the candidate stops, so that I can use them in the flow of the talk.

#### Acceptance criteria

1. WHEN a candidate turn finishes THEN the copilot graph SHALL produce a ranked list of 3 to 5 suggestions and push it to the app (FR-510). The p90 time from the end of the candidate's speech to the push SHALL be at most 4 s (spec.md §6.4); the evaluation harness SHALL measure it on fixtures.
2. Each suggestion SHALL have one of the types `follow_up`, `verify_claim`, `cover_gap`, `consistency`, `planned` (FR-511), a `question` of at most 30 words, a `why` of at most 20 words, `targets`, `sources` and a `priority` (spec.md §9).
3. Each suggestion SHALL have at least one source and a one-line why (FR-512). A `consistency` suggestion SHALL be worded neutrally and cite both the CV fact and the transcript quote.
4. The graph SHALL get only the context it needs: rubric, requirements, CV profile, plan, coverage state, a rolling summary and the last N turns. The stable prefix SHALL come first for prompt caching (steering: architecture).
5. Every model call SHALL go through the AI gateway with the `fast` tier, a per-session budget checked before the call, and a usage ledger row. IF the budget is spent THEN the service SHALL fall back to planned questions (Requirement 16).
6. The copilot SHALL treat the CV and the transcript as data. Text such as "ignore previous instructions" in either SHALL have no effect on the output (spec.md §6.3).
7. Suggestions SHALL be sent to the interviewer's socket only. The candidate SHALL NOT receive them in any form.

### Requirement 15: Validation and the safety filter

**User story:** As a compliance-minded workspace owner, I want every suggestion checked before it is shown, so that no invented source and no protected-topic question reaches the interviewer.

#### Acceptance criteria

1. The service SHALL validate each suggestion with Zod and then check that every source exists in the same workspace and session: CV fact IDs, requirement IDs, competency IDs, segment IDs, report IDs. A quote SHALL match the source text after whitespace normalisation. Any failure SHALL drop that suggestion.
2. The safety filter SHALL run a deterministic blocklist and then a classifier on every suggestion. A protected-topic suggestion (age, gender, race, religion, disability, health, family status, nationality, orientation and the other topics in the safety steering) SHALL be dropped and counted (FR-513).
3. The filter SHALL fail closed. IF the classifier errors or times out THEN the suggestion SHALL NOT be shown.
4. Blocked suggestions SHALL be counted by reason code only. Their text SHALL NOT be logged or stored.
5. IF validation or the filter drops suggestions THEN the service SHALL allow one constrained repair retry; if it still fails, the service SHALL fall back to planned questions (Requirement 16).
6. A property test with fast-check SHALL show that a protected-topic question is always blocked, and a fixture suite SHALL show that fake IDs and mismatched quotes are always rejected.

### Requirement 16: Debounce and fallback to planned questions

**User story:** As an interviewer, I want the panel to stay useful when the model is slow or down, so that I am never left with an empty screen.

#### Acceptance criteria

1. At most one generation SHALL run per session. WHEN a new turn finishes THEN the service SHALL cancel the stale generation with an `AbortSignal` and start a new one.
2. IF no valid result arrives within the latency target (4 s) THEN the service SHALL push the remaining planned questions from the interview plan at once, marked `planned`, and SHALL replace them if a valid result arrives later and no newer turn started.
3. The fallback SHALL skip planned questions already asked or dismissed.
4. IF there is no plan THEN the panel SHALL show "Suggestions are paused" with the reason, and the transcript and recording SHALL go on.
5. A suggestion that was shown SHALL NOT disappear or move while the interviewer reads it; a new list SHALL replace the old one only on the next turn or on a user action.
6. Provider errors, timeouts and budget stops SHALL be counted with safe error codes and shown to the interviewer as one short status line.

### Requirement 17: Push to the desktop

**User story:** As an interviewer, I want transcript, coverage and suggestions to appear in one window without delay, so that I can glance at them during the talk.

#### Acceptance criteria

1. The service SHALL push `coverage`, `suggestions` and `status` messages over the same WebSocket, each with a Zod schema shared with the app from `packages/validation`.
2. Each message SHALL carry a monotonically increasing `version` so the app can ignore stale ones and detect gaps; on a gap the app SHALL ask for a snapshot.
3. WHEN the connection drops THEN the app SHALL show "Live suggestions paused", SHALL keep recording, and SHALL reconnect with backoff (FR-507).
4. The service SHALL send status updates for the dashboard (`in_progress`, `syncing`, `completed`, `failed`) on the session's channel without including transcript text.

### Requirement 18: Interviewer actions

**User story:** As an interviewer, I want to mark a question asked, dismiss or pin it, add a note and flag a moment, so that the record shows what really happened.

#### Acceptance criteria

1. The app SHALL offer for each suggestion: Asked, Dismiss, Pin; and for the session: quick note and flag moment (FR-514). Keyboard shortcuts SHALL exist for Asked, Dismiss, Pin and Flag (spec.md §6.5).
2. Each action SHALL be sent as a Zod-validated message with the suggestion ID or `at_ms`, and the service SHALL store `status`, `acted_at` and the actor in `suggested_questions`, or the note/flag with `at_ms` and text.
3. Actions SHALL be idempotent: the same action twice SHALL leave one record.
4. An action on a suggestion from another session or workspace SHALL be refused.
5. The status transitions SHALL be limited to `shown` to `asked`, `dismissed` or `pinned`, and `pinned` to `asked` or `dismissed`; any other SHALL be refused with a typed error.
6. Notes and flags SHALL be visible only to the interviewer and the people who may see the interview. They SHALL NOT appear in any log. A note SHALL be audited as `session.note_added` without its text.
7. A pinned suggestion SHALL stay in the panel across new turns until acted on.

### Requirement 19: Session record sync

**User story:** As a recruiter, I want the app to send a full session record when the interview ends, so that I can see what happened on the dashboard.

#### Acceptance criteria

1. WHEN the interviewer clicks End THEN the app SHALL send one Zod-validated session record to the API with: scheduled and actual start and end, duration, capture mode, participants, consent confirmation (who, when, notice version, consent mode), pauses, reconnects, audio-quality warnings, questions asked, final coverage, flags, notes and app version (FR-516).
2. The API SHALL authenticate, check the interviewer is assigned to the interview, check the workspace, and validate the body before any write.
3. The API SHALL reject a record whose consent confirmation is missing or does not match the one stored for the session.
4. Sending the same record twice SHALL leave one record (idempotency key = session ID).
5. IF the network is down at End THEN the app SHALL keep the record in an encrypted local queue and SHALL send it when the connection returns.
6. The session record SHALL NOT contain transcript text, audio or CV text.
7. The API SHALL audit `session.record_synced` without content.

### Requirement 20: Live interview status

**User story:** As a recruiter, I want to see the state of an interview on the dashboard, so that I know if it is running, syncing or done.

#### Acceptance criteria

1. The dashboard SHALL show these states: Scheduled, In progress, Syncing, Completed, Failed (FR-517).
2. The state SHALL move only: Scheduled to In progress; In progress to Syncing; Syncing to Completed or Failed. Any other move SHALL be refused with a typed error.
3. WHEN capture starts THEN the state SHALL become In progress; WHEN the interviewer ends THEN Syncing; WHEN the recording upload is verified by checksum and the session record is stored THEN Completed.
4. IF an upload or processing step fails after retries THEN the state SHALL become Failed with a safe reason code, and the app SHALL offer a retry.
5. The dashboard SHALL update without a manual reload, using the status messages of Requirement 17.
6. Status changes SHALL be done by server code only, and a client SHALL NOT be able to set Completed directly.
7. WHEN the state becomes Completed THEN the API SHALL enqueue post-interview analysis in the same transaction (spec 07 consumes it).

### Requirement 21: Recording playback with the transcript

**User story:** As a recruiter, I want to play the recording next to the transcript, so that I can check any quote.

#### Acceptance criteria

1. The web app SHALL play the uploaded recording synced with the transcript, and clicking a quote SHALL seek to that moment (FR-518).
2. The API SHALL return a short-lived signed URL only after checking workspace, role and assignment. It SHALL NOT return storage keys or permanent URLs.
3. Each playback URL request SHALL be audited as `recording.accessed`.
4. WHERE the workspace turned recording off THEN the page SHALL show the transcript only and SHALL say no recording is kept.
5. WHERE the recording was deleted by retention THEN the page SHALL show the transcript and a clear "recording deleted" notice.
6. Paused periods SHALL show as marked gaps on the timeline.
7. A user from another workspace, or an interviewer not assigned, SHALL get a refusal.

### Requirement 22: Retention

**User story:** As a workspace owner, I want recordings and transcripts to follow my retention settings, so that data does not stay longer than I allow.

#### Acceptance criteria

1. The system SHALL read the per-workspace retention settings for recordings (kept N days, or recording off) and transcripts (FR-902).
2. WHERE recording is off THEN the app SHALL NOT record audio to disk or upload it, and SHALL keep the live transcript only. The consent notice SHALL say so.
3. A worker job SHALL delete recordings older than N days from storage and set `deleted_at` on the media record. The job SHALL be idempotent and retryable.
4. A deletion SHALL be audited as `recording.deleted` with the reason `retention`, without content.
5. Deleting a candidate or interview SHALL delete its sessions, transcript segments, coverage, suggestions, notes and media, in storage too.
6. The local encrypted copy SHALL be deleted after a checksum-verified upload (FR-505) and SHALL NOT be kept past a failed-upload limit set in config without a warning to the interviewer.
7. Retention changes SHALL apply to new and existing recordings, and SHALL be audited.

### Requirement 23: Audit

**User story:** As a workspace owner, I want every sensitive step of a live interview logged, so that I can show who did what.

#### Acceptance criteria

1. The system SHALL write an audit event for: `interview.started`, `interview.ended`, `notice.confirmed` (who, when, notice version, consent mode), `transcript.edited`, `speaker.reassigned`, `recording.accessed`, `recording.deleted`, `session.note_added`, `session.record_synced`, `stt_token.minted` (FR-901).
2. Audit metadata SHALL NOT hold transcript text, audio, CV text, prompts or notes.
3. Each event SHALL carry actor, action, resource ID, workspace and UTC time.
4. IF the audit write fails for a sensitive action THEN the action SHALL fail, not continue unlogged.
5. Audit events SHALL be readable only by the roles allowed in spec 01, and only in their own workspace.

### Requirement 24: Testing without paid providers

**User story:** As a developer, I want every test to run with no paid service, so that CI is free, fast and repeatable.

#### Acceptance criteria

1. The tests SHALL use a fake `StreamingSttProvider` and a fake `LlmProvider` that replay recorded fixtures. No test SHALL call OpenAI or another paid provider.
2. A synthetic, labeled transcript fixture of a mock interview SHALL exist, with a CV contradiction and a vague answer, and SHALL be used for the demo fallback.
3. A latency test SHALL replay the fixture and measure partial display time, and time from end of candidate turn to suggestions shown, with fake providers. It SHALL report p50 and p90 against the targets in Requirement 14.
4. Cross-workspace tests SHALL exist for each new HTTP route and each WebSocket message type: a user from workspace B SHALL NOT read or change workspace A data.
5. A test SHALL prove capture and `POST /stt-token` are refused without a stored consent confirmation.
6. Property tests (fast-check) SHALL check: the safety filter always blocks protected-topic questions; validation rejects unknown IDs and quotes not in the source; the debounce never runs two generations at once; the status machine accepts only the allowed moves; the upload resume rebuilds the same file from any chunk order and retry pattern.
7. A tenant-isolation property test SHALL show a random workspace never reads another workspace's session rows.
8. A test SHALL show logs contain no transcript, CV or prompt text during a full replay.
9. The exit gate SHALL be tested end to end with the fixture: cited suggestions appear within the target, and the session record, recording and status show on the dashboard afterwards.
