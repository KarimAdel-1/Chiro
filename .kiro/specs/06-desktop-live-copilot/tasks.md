# Implementation Plan: Desktop App & Live Copilot (Phase 3)

Each task ends with its verification step; report exact commands and results. Tasks 2–11 are server side and don't need the desktop app; tasks 12–15 build `apps/desktop`; tasks 10 and 15 need spec 02 tasks 1–7 (gateway, safety, WorkflowRunner). Task 3 needs the spec 05 tables (interviews, plans) to exist. Tests never call a paid provider (fake STT and fake LLM replay fixtures). Stop and ask before any task marked **⚠ decision**.

- [ ] 0. **⚠ decision** Confirm the pending owner decisions: D1 (desktop sign-in with a one-time code and PKCE), D2 (only the assigned interviewer runs a session), D3 (consent default is explicit agreement; placeholder notice wording), D4 (recording on by default, 90 days), D7 (3 to 5 suggestions per turn), D10 (a missing plan does not block the start), D11 (End prompt after 5 minutes of silence)
  - Record each answer in `requirements.md` ("Decisions recorded in this spec"); a changed decision is fixed in the three documents before code starts
  - _Requirements: 1.1, 2.2, 3.4, 8.1, 9.1, 14.1, 22.1_

- [ ] 1. **⚠ decision** Capture spike (1 day, throwaway code under `apps/desktop/spike/`, not shipped)
  - [ ] 1.1 Electron on Windows 11: system-audio loopback plus microphone as two separate channels, any meeting app; record whether echo cancellation holds with and without headphones
  - [ ] 1.2 `setContentProtection(true)`: confirm the window is black or absent in a screen share of a generic call window; record the Windows builds tested and what the self-check can detect
  - [ ] 1.3 One STT provider through `client.realtime.clientSecrets.create` (`ai-sdk.md`): measure first-partial time and end of candidate speech to final segment, for both channels
  - [ ] 1.4 In-person mode: provider diarization quality on a two-person room recording; decide if a fallback STT adapter is needed (spec.md §14 item 2)
  - [ ] 1.5 Tune D8 (silence length for a turn end) on the recorded samples
  - [ ] 1.6 Write the findings (numbers, Windows build, decisions) into `docs/kiro/dev-log.md` and into the Decisions section of `requirements.md`; ask the owner before building on a failed result (for example content protection or loopback not working)
  - Verify: the owner confirms the findings; no spike code is imported by the app
  - _Requirements: 4.2, 5.2, 5.4, 7.2, 7.3, 12.1, 14.1_

- [ ] 2. Shared schemas, permissions and error codes
  - [ ] 2.1 Add `packages/validation/src/desktop.ts`: every HTTP body and response in design.md, the WebSocket client and server messages, `SessionRecordBody`, `CoverageLevel`, `Suggestion`, `SourceRef`, status and session-event enums; strict objects; size limits
  - [ ] 2.2 Add the permissions `sessions.run`, `sessions.read`, `recordings.play` to `packages/shared` with the role map from design.md (interviewer assigned only); update the snapshot test
  - [ ] 2.3 Add the error codes from design.md ("Error codes") to `packages/shared`, with safe user-facing messages
  - [ ] 2.4 Unit tests: unknown fields rejected, oversized text rejected, a suggestion without a source rejected, a score or rating field in a briefing or suggestion rejected
  - Verify: `pnpm --filter @ii/shared --filter @ii/validation test` then `pnpm --filter @ii/shared --filter @ii/validation typecheck`
  - _Requirements: 3.6, 4.10, 11.2, 14.2, 14.3, 15.1, 17.2, 18.2, 19.1, 19.6, 23.2_

- [ ] 3. Database schema, RLS and integrity
  - [ ] 3.1 Drizzle schema for the Phase 3 tables in design.md: `workspace_capture_settings`, `desktop_sessions` (token hashes only), `interview_consents`, `interview_sessions`, `session_events`, `transcript_segments`, `coverage_events`, `suggested_questions`, `session_notes`, `media_assets` and `media_chunks` (enums, composite FKs, unique and index lines)
  - [ ] 3.2 Migration: tables, RLS policies on every table, minimal grants (consents and session events append-only), status-transition trigger (Scheduled to In progress to Syncing to Completed or Failed), capture settings backfill for existing workspaces
  - [ ] 3.3 Insert the capture settings row in `createWorkspace` (same transaction)
  - [ ] 3.4 Repositories (Scope only): `sessions`, `transcript`, `media`, `capture-settings`; every query also filters on `workspace_id`
  - [ ] 3.5 RLS integration tests for every new table; composite-FK cross-workspace rejection; append-only grants; the status trigger refuses a skip to Completed; cascade on interview and candidate delete
  - [ ] 3.6 Property test (fast-check): random workspaces and sessions, each workspace lists only its own session, segment, suggestion and media rows
  - Verify: `pnpm db:migrate && pnpm test:integration --filter @ii/database`
  - _Requirements: 8.5, 11.4, 18.5, 20.2, 20.6, 22.5, 24.7_

- [ ] 4. Desktop sign-in API
  - [ ] 4.1 `POST /desktop/auth/start`, `/exchange`, `/revoke` with PKCE; one-time code that expires in 60 seconds and works once; token stored as a hash; revocable; tied to one user and one membership
  - [ ] 4.2 Bearer-token authentication in `withApi` for desktop calls, with the same membership, role and resource checks; a removed membership or a revoked token fails the next call with a typed error
  - [ ] 4.3 Audit `desktop.signed_in`, `desktop.signed_out`, `desktop.token_revoked` (IDs only)
  - [ ] 4.4 Tests: reused, expired and mismatched code refused; revoked token refused; removed member refused; cross-workspace refusal; route-coverage test still passes
  - Verify: `pnpm test:integration --filter @ii/web`
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7_

- [ ] 5. Interview list and briefing API
  - [ ] 5.1 `GET /desktop/interviews/today` (+ `?range=week`): assigned interviews only, `scheduled` or `in_progress`, only the fields the list needs; an `in_progress` interview stays listed
  - [ ] 5.2 `GET /interviews/:id/briefing`: CV summary, requirements, plan, follow-ups, each with its source; assigned interviewer only; "No plan yet" when there is none (D10); no score, rating or ranking field; audited as `interview.briefing_opened`
  - [ ] 5.3 Tests: an owner, recruiter or hiring manager who is not assigned gets a refusal; no CV text or storage key in the list; the briefing carries no score field; cross-workspace refusal for both routes
  - Verify: `pnpm test:integration --filter @ii/web`
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7_

- [ ] 6. Consent, session start and STT token
  - [ ] 6.1 `POST /interviews/:id/consent`: assigned interviewer on that device; stores who, when (server time), notice version, consent mode and capture mode; append-only; audited as `interview.consent_confirmed` and `notice.confirmed`; "declined" path returns the "do not record" outcome
  - [ ] 6.2 Workspace capture settings: consent mode (default explicit agreement), notice text and read-aloud script with versions, recording on or off, retention days, minute quota, maximum duration; owner-only update; audited
  - [ ] 6.3 `POST /interviews/:id/sessions`: refused without a consent record; creates the session as `scheduled` and moves it to `in_progress` on first capture event
  - [ ] 6.4 `POST /sessions/:id/stt-token`: authenticate, check assignment and consent, check quota and maximum duration, mint one token per channel with `client.realtime.clientSecrets.create` inside the STT adapter in `packages/ai` (no other SDK import); expiry of 10 minutes or less; token not stored or logged; rate limited per user and per interview; typed `stt_unavailable` on provider error; audited as `stt_token.minted`
  - [ ] 6.5 Tests: no consent means no session and no token; another user's consent refused; the provider key never appears in a response; the token body is not in logs or audit; rate limit and quota enforced; fake provider only
  - Verify: `pnpm test:integration --filter @ii/web --filter @ii/ai`
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.7, 4.8, 4.9, 4.10, 8.2, 8.3, 8.4, 8.5, 8.6, 8.7, 8.8, 8.9, 22.1, 22.2, 23.1_

- [ ] 7. Events, media upload, session record and end
  - [ ] 7.1 `POST /sessions/:id/events`: append `started`, `paused`, `resumed`, `disconnected`, `reconnected`, `quality_warning`, `ended` with `at_ms`; idempotent per event ID; paused periods stored as intervals
  - [ ] 7.2 Media: `POST /sessions/:id/media/:channel` (open), `PUT .../chunks/:idx` (signed upload, SHA-256 verified on the server), `GET .../media/:channel` (which chunks are stored, for resume), `POST .../complete` (whole-file checksum from the manifest; `upload_status` complete or failed; enqueue the post-upload job in the same transaction). Refused when recording is off. Audit `recording.uploaded` and `recording.failed`, session level, no content
  - [ ] 7.3 `POST /sessions/:id/record`: Zod-validated session record, idempotent per session ID, consent must match the stored one, no transcript text, audio or CV text; audited as `session.record_synced`
  - [ ] 7.4 `POST /sessions/:id/end` and the server-side status machine: In progress to Syncing on End, to Completed when all channels are verified and the record is stored (or transcript only when recording is off), to Failed with a safe reason after retries; Completed enqueues the post-interview analysis job in the same transaction; a client cannot set Completed
  - [ ] 7.5 `interview.started` and `interview.ended` audit events
  - [ ] 7.6 Tests: resume after a dropped upload uploads only missing chunks; a wrong chunk checksum is refused; the same record twice leaves one record; mismatched consent refused; Completed cannot be set by a client; cross-workspace refusal on every route; route-coverage test passes
  - Verify: `pnpm test:integration --filter @ii/web --filter @ii/storage`
  - _Requirements: 9.4, 9.5, 9.6, 9.8, 9.11, 10.2, 19.1, 19.2, 19.3, 19.4, 19.6, 19.7, 20.1, 20.2, 20.3, 20.4, 20.6, 20.7, 23.1, 23.3, 23.4_

- [ ] 8. Realtime service: authentication, ingest and transcript store
  - [ ] 8.1 `apps/realtime`: authenticate the desktop token on connect; check workspace, assignment and consent; Zod-parse every message; drop a malformed, oversized or unknown message with a typed error; never log message text
  - [ ] 8.2 `TranscriptSource` interface and the desktop-WebSocket implementation (so the copilot does not know where segments come from); the fixture source from D12 plugs into the same interface in task 17
  - [ ] 8.3 Accept final segments only; store each in `transcript_segments` through the tenant-scoped repository; transcript edits (speaker or text) stored with `edited_by`
  - [ ] 8.4 Resume: a reconnect within 2 minutes restores last `seq`, coverage and suggestions state; flush pending segments on session close
  - [ ] 8.5 Push plumbing: `coverage`, `suggestions` and `status` messages with a monotonically increasing `version`; suggestions only to the interviewer's socket; status messages for the dashboard
  - [ ] 8.6 Tests: connect without a token, with another workspace's session, without consent and as an unassigned user all refused; oversized and unknown messages dropped; duplicate `seq` stored once; resume after a drop; a second socket for the same session is not sent suggestions unless it is the assigned interviewer
  - Verify: `pnpm --filter @ii/realtime test && pnpm --filter @ii/realtime test:integration`
  - _Requirements: 11.1, 11.2, 11.3, 11.4, 11.5, 11.6, 11.7, 14.7, 17.1, 17.2, 17.4, 24.4_

- [ ] 9. Turn detector and coverage
  - [ ] 9.1 Turn detector as a pure function over segments and a clock: candidate turn ends on a speaker switch or after the D8 silence; turns under 4 words don't trigger; transcript timing and speaker labels only
  - [ ] 9.2 Coverage classifier agent `copilot.coverage` (registry entry in design.md) and `apply_coverage` in code: drop unknown target or segment IDs, never lower a level, manual override stored with `set_by`; a failure leaves coverage unchanged and records a safe code
  - [ ] 9.3 Persist `coverage_events` and push `coverage` messages
  - [ ] 9.4 Tests with fixtures: turn end on switch and on silence, short turn ignored, coverage never goes down, unknown IDs dropped, classifier timeout keeps the old state, no score or quality judgement in the output
  - Verify: `pnpm --filter @ii/realtime --filter @ii/ai test`
  - _Requirements: 12.1, 12.2, 12.3, 12.4, 13.1, 13.2, 13.3, 13.4, 13.5, 13.6_

- [ ] 10. Copilot graph: suggestions, validation, safety and fallback (needs spec 02 tasks 1–7)
  - [ ] 10.1 Register the agent `copilot.suggest` and its prompts in the registry (tier `fast`, versioned prompt, output schema, budgets, timeout, retries) with the prompt files under `packages/ai/prompts/`
  - [ ] 10.2 Graph nodes from design.md (`load_context`, `coverage_update`, `apply_coverage`, `rank_candidates`, `suggest`, `validate`, `repair`, `fallback_plan`, `persist_and_push`), routing in code, through the gateway only; per-session budget checked before each call
  - [ ] 10.3 Context pack: rubric, requirements, CV profile, plan, coverage, rolling summary and the last turns only; CV and transcript wrapped as data; fixed system policy
  - [ ] 10.4 Validation: Zod, then every source exists in the same workspace, quotes match the source text, word limits, then deterministic blocklist and classifier; fail closed; blocked items counted by reason code, text neither logged nor stored; one constrained repair retry
  - [ ] 10.5 Debounce: at most one generation per session; a new turn cancels the stale one; fallback to remaining planned questions after 4 s, on budget stop or after two failed validations, skipping asked and dismissed ones; "Suggestions are paused" when there is no plan; shown suggestions never move while being read
  - [ ] 10.6 Fixture tests: a vague answer yields a follow-up; a CV contradiction yields a neutral `consistency` suggestion with both sources; a prompt-injection line in the CV and in the transcript has no effect; a made-up segment ID is dropped
  - [ ] 10.7 Property tests (fast-check): protected-topic questions are always blocked (and an LLM-side classifier error also blocks); validation rejects any suggestion with an unknown source; spend never exceeds the session budget
  - Verify: `pnpm --filter @ii/ai test` then `pnpm --filter @ii/realtime test`
  - _Requirements: 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 14.7, 15.1, 15.2, 15.3, 15.4, 15.5, 15.6, 16.1, 16.2, 16.3, 16.4, 16.5, 16.6_

- [ ] 11. Interviewer actions
  - [ ] 11.1 WebSocket messages for Asked, Dismiss, Pin, quick note and flag; validated by Zod; stored in `suggested_questions` (status, `acted_at`) and `session_notes` with `at_ms`
  - [ ] 11.2 Allowed transitions only (`shown` to `asked`, `dismissed` or `pinned`; `pinned` to `asked` or `dismissed`); idempotent; an action on another session's or workspace's suggestion refused; pinned suggestions stay across turns
  - [ ] 11.3 Notes and flags visible only to the interviewer and the people who may see the interview; audit has no note text
  - [ ] 11.4 Tests: transitions, idempotency, cross-session and cross-workspace refusal, pinned stays after a new turn
  - Verify: `pnpm --filter @ii/realtime test && pnpm --filter @ii/realtime test:integration`
  - _Requirements: 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 18.7_

- [ ] 12. Desktop app shell: process model, sign-in, list and briefing
  - [ ] 12.1 `apps/desktop` workspace package (`@ii/desktop`): Electron main, preload and renderer with context isolation, no Node in the renderer, `sandbox` on, a strict content security policy; typed IPC surface from design.md validated with Zod on both sides; only allowed navigation; `kivra://` protocol handler
  - [ ] 12.2 Dependency licence check for Electron, the build tooling and any audio or encryption library; add the allow-list entries only if the licence passes (ADR-014)
  - [ ] 12.3 Sign-in screen through the system browser, PKCE, token in `safeStorage`; sign-out; handling of a revoked token
  - [ ] 12.4 Interview list (today and "Show all upcoming"), empty state "No interviews assigned for today", and the briefing screen with sources and "No plan yet"; shared components from `packages/ui`
  - [ ] 12.5 Tests: IPC channels reject unknown and malformed messages; the renderer cannot reach the token; a Playwright-driven Electron smoke test opens the app with a stubbed API
  - Verify: `pnpm --filter @ii/desktop typecheck && pnpm --filter @ii/desktop test && pnpm licenses:check`
  - _Requirements: 1.1, 1.2, 1.4, 1.5, 1.6, 2.1, 2.3, 2.4, 2.5, 3.1, 3.3, 3.4, 3.6_

- [ ] 13. Capture, audio check and consent gate
  - [ ] 13.1 Capture modes: video call (system loopback + microphone as separate channels, candidate label default, diarization on the system channel for panels) and in person (microphone, diarization, one-click "this speaker is the candidate"); echo cancellation on the microphone; no voice features computed
  - [ ] 13.2 Audio check: live level per channel, pass after 2 s above the floor, device pickers, headphone advice, test audio neither recorded nor sent; Start disabled until every required channel and the consent gate have passed
  - [ ] 13.3 Consent gate screen: workspace read-aloud script, notice version, consent mode; "transcribed, not recorded" wording when recording is off; decline path ("Do not record"); not skippable by keyboard; the same in compact and normal modes
  - [ ] 13.4 Direct STT streaming: request tokens per channel, open the provider streams with the short-lived token, send final segments to `apps/realtime`; renew a token before expiry; speaker correction control
  - [ ] 13.5 Tests with a fake audio source and a fake STT provider: Start stays disabled until checks pass; nothing opens before consent; decline path leaves no session; test audio is not sent
  - Verify: `pnpm --filter @ii/desktop test`
  - _Requirements: 4.1, 4.4, 4.6, 5.1, 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 6.1, 6.2, 6.3, 6.4, 6.5, 6.6, 8.1, 8.2, 8.3, 8.6, 8.9, 8.10, 11.5_

- [ ] 14. Local recording, encryption, resumable upload, pause and network drops
  - [ ] 14.1 Recorder: one Opus/WebM track per channel in 5 MB-or-10 s chunks; AES-256-GCM per chunk; per-session key in `safeStorage`; SHA-256 per chunk and a manifest; recording off writes no audio
  - [ ] 14.2 Upload queue: signed-URL upload during and after the session, resume from the server's list of stored chunks, backoff, whole-file checksum on complete; delete the local encrypted files and key only after the server confirms every channel; delete unuploaded recordings when the retention window passes
  - [ ] 14.3 Crash recovery: find an unfinished session on start, offer to resume the upload, never to resume capture silently; low-disk warning before and during capture
  - [ ] 14.4 Pause and resume: nothing recorded or sent while paused, events stored, ending while paused works; maximum-duration stop with a warning 5 minutes before
  - [ ] 14.5 Network and capture failures: keep recording, show "Live suggestions paused", record `disconnected` and `reconnected`, send queued segments, warn when capture stops (device removed, permission lost, disk full)
  - [ ] 14.6 Encrypted local queue for the session record when End happens offline
  - [ ] 14.7 Tests: tamper with a chunk and decryption fails; kill the upload midway and resume with only missing chunks; local copy exists until the checksum is confirmed and is gone after; recording off leaves no audio file; pause leaves a gap and no audio in it
  - Verify: `pnpm --filter @ii/desktop test && pnpm --filter @ii/web test:integration`
  - _Requirements: 9.1, 9.2, 9.3, 9.4, 9.7, 9.8, 9.9, 9.10, 9.12, 10.1, 10.2, 10.3, 10.4, 10.5, 10.6, 10.7, 10.8, 19.5, 22.6_

- [ ] 15. Live window: transcript, coverage, suggestions and actions
  - [ ] 15.1 Three-column layout (transcript | suggestions | coverage) and compact single-column always-on-top mode; content protection turned on only after the consent gate; startup self-check and the warning the interviewer must acknowledge where protection is missing
  - [ ] 15.2 Live transcript with partials and speaker labels; coverage panel (not covered, touched, covered; manual set); suggestions with type, large question text, one-line why and clickable sources; shown items never move, new lists replace on the next turn, pinned items stay
  - [ ] 15.3 Actions: Asked, Dismiss, Pin, quick note, flag, Pause; keyboard shortcuts; keyboard-operable end to end; "Live suggestions paused" state; End flow (long-silence prompt after 5 minutes, session record send, upload status)
  - [ ] 15.4 Design and accessibility rules from `ui.md`: WCAG 2.2 AA focus, contrast and size; no meaning by colour alone; no flashing; no score, rating or ranking anywhere in the window
  - [ ] 15.5 Tests: component tests for each panel; a test that fails if any live component renders a score or rating field; keyboard-only run of Asked, Dismiss, Pin, Flag; axe check on the three layouts
  - Verify: `pnpm --filter @ii/desktop test && pnpm --filter @ii/desktop lint`
  - _Requirements: 7.1, 7.2, 7.3, 7.4, 7.5, 7.6, 10.4, 11.5, 13.2, 13.5, 13.6, 14.1, 14.3, 16.4, 16.5, 17.3, 18.1, 18.7, 19.1, 19.5_

- [ ] 16. Dashboard status, playback, retention and audit
  - [ ] 16.1 Interview status badges (Scheduled, In progress, Syncing, Completed, Failed with a safe reason) on the Interviews page and the interview detail, updating without a reload from the status messages; shared components from `packages/ui`
  - [ ] 16.2 Recording player synced with the transcript: click a quote to seek; paused gaps marked on the timeline; `POST /sessions/:id/playback-url` returns a short-lived signed URL after the role and assignment check and is audited as `recording.accessed`; transcript-only and "recording deleted by retention" states
  - [ ] 16.3 Capture settings screen for owners (consent mode, notice text and script with versions, recording on or off, retention days)
  - [ ] 16.4 Worker job `recording.retention`: delete recordings older than N days from storage, set `deleted_at`, audit `recording.deleted` with reason `retention`; applies to new and existing recordings; setting changes audited; deletion of an interview or candidate removes sessions, segments, coverage, suggestions, notes, media rows and objects (file deletion after commit)
  - [ ] 16.5 Audit check: every event in Requirement 23.1 is written, metadata holds no content, a failed audit write fails the sensitive action, events readable only by allowed roles in their own workspace
  - [ ] 16.6 Tests: status badge follows the server state; playback refused for another workspace and for an unassigned interviewer; retention job deletes only expired recordings and is idempotent; cascade delete leaves no object behind; audit tests per action
  - Verify: `pnpm test:integration --filter @ii/web --filter @ii/worker`
  - _Requirements: 20.1, 20.4, 20.5, 21.1, 21.2, 21.3, 21.4, 21.5, 21.6, 21.7, 22.1, 22.2, 22.3, 22.4, 22.5, 22.7, 23.1, 23.2, 23.3, 23.4, 23.5_

- [ ] 17. Synthetic fixtures and the fallback transcript source
  - [ ] 17.1 `evals/fixtures/mock-interview/`: a synthetic transcript of a mock interview for a seeded role and candidate, labelled synthetic, with a vague answer and an answer that contradicts a CV claim; expected suggestions listed as cited, validated results
  - [ ] 17.2 Fake `StreamingSttProvider` and fake `LlmProvider` that replay recorded fixtures; they refuse to run when a real key is configured in the test environment
  - [ ] 17.3 `FixtureTranscriptSource` (D12): plays the fixture into live mode; available only in development and demo builds, never in a production workspace
  - Verify: `pnpm --filter @ii/ai test && pnpm --filter @ii/realtime test`
  - _Requirements: 24.1, 24.2_

- [ ] 18. Cross-cutting tests: isolation, latency, properties and logs
  - [ ] 18.1 Tenant-isolation suite covers every new HTTP route and every WebSocket message type (a user from workspace A, with B's IDs in the path and in the body)
  - [ ] 18.2 Consent test: capture, session start, `POST /stt-token` and the WebSocket are refused without a stored consent confirmation
  - [ ] 18.3 Latency test replays the fixture and measures partial display time and the time from the end of a candidate turn to the shown suggestions; fails above the target (4 s at p90, with the fake provider's recorded delays)
  - [ ] 18.4 Property tests in one place: safety filter, validation, budget, and the tenant-isolation property
  - [ ] 18.5 Log test: a full replay writes no transcript, CV or prompt text to logs or audit
  - Verify: `pnpm test && pnpm test:integration`
  - _Requirements: 4.1, 8.3, 14.1, 15.6, 24.3, 24.4, 24.5, 24.6, 24.7, 24.8_

- [ ] 19. End-to-end and exit gate
  - [ ] 19.1 Playwright E2E with the fixture: a recruiter schedules an interview for a seeded application, the interviewer signs in to the desktop app (stubbed browser step), reads the briefing, passes the audio check and the consent gate, starts, sees the live transcript, coverage and cited suggestions, takes the follow-up and the consistency question, pauses, resumes, ends; the dashboard goes In progress, Syncing, Completed; the recording plays with the transcript
  - [ ] 19.2 Screen-share check on Windows 11 (manual, recorded in the dev log with a screenshot under `docs/kiro/media/`): the copilot window is hidden from a generic call window share
  - [ ] 19.3 Hook and dev-log evidence: the `packages/ai` test hook and the migration RLS hook ran during this phase; add the dev-log entries (spec-driven versus vibe, what failed, how it was fixed)
  - [ ] 19.4 Run the full checks: lint, typecheck, unit and integration tests, licence check, secret scan; run the demo script from spec.md §13 steps 4 and 5 once on a clean setup
  - [ ] 19.5 **Exit gate (spec.md §12):** a live mock interview produces cited suggestions within the latency target, and the recording and session details appear on the dashboard afterwards. Every requirement in `requirements.md` is covered by a ticked task
  - Verify: `pnpm lint && pnpm typecheck && pnpm test && pnpm test:integration && pnpm test:e2e && pnpm licenses:check && pnpm test:hooks`
  - _Requirements: 3.1, 7.2, 9.7, 14.1, 14.3, 17.4, 19.1, 20.3, 21.1, 24.9_
