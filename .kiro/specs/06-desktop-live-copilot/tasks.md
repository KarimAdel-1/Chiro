# Implementation Plan: Desktop App, Live Copilot & Practice Interviews (Phase 3)

Each task ends with its verification step; report exact commands and results. The order puts the judges' path first: shared contracts and schema (tasks 2–5), the realtime copilot core (6–12), practice interviews in the browser (13–16), then the desktop app and its server routes (17–26), then dashboard wiring, retention, audit and the exit gate (27–31). Tasks 5–16 need spec 02 (gateway, registries, `WorkflowRunner`, `SafetyFilter`); tasks 19–21 and 27 need the spec 05 tables (`interviews`, `interview_participants`, `interview_plans`). Tests never call a paid provider: they use `FakeLlmProvider`, the fake STT minter, the fake speech provider and fixtures (`AI_FAKE=1`, `AI_DISABLED=1`). Stop and ask before any task marked **⚠ decision** or **⚠ paid call: ask first**.

- [x] 0. **⚠ decision** Confirm the pending owner decisions: D1 (browser sign-in with PKCE, Better Auth `bearer` sessions), D2 (only the assigned interviewer runs a session), D3 (explicit agreement by default, placeholder wording), D4 (retention 90 / 365 / 7 days), D7 (3 to 5 suggestions), D10 (no plan doesn't block; requirement-based fallback), D11 (End prompt after 5 minutes of silence), D15 (no transcripts or recordings for hiring managers), D17 (seeded and generated synthetic personas), D18 (practice limits), D23 (unsigned NSIS installer on GitHub Releases), D24 (lost access: recording stops after 5 minutes)
  - Status: done (17 Nov 2026). The owner confirmed D1, D2, D3, D4, D7, D10, D11, D15, D17, D18, D23 and D24 as proposed ("confirm"); recorded in `requirements.md`. No decision changed, so design.md and tasks.md need no edit. `git grep -n "Pending product-owner confirmation" .kiro/specs/06-desktop-live-copilot/requirements.md` returns nothing.
  - Record each answer in `requirements.md` ("Decisions recorded in this spec"); a changed decision is fixed in all three documents before code starts
  - Verify: `git grep -n "Pending product-owner confirmation" .kiro/specs/06-desktop-live-copilot/requirements.md` lists only the decisions the owner left open
  - _Requirements: 1.1, 2.2, 5.1, 12.6, 12.8, 17.1, 21.3, 27.5, 28.1, 30.2, 34.1, 35.1_

- [ ] 1. **⚠ decision** **⚠ paid call: ask first** Capture and latency spike (1 day; throwaway code in `spikes/desktop-capture/`, outside the pnpm workspace, never imported)
  - [ ] 1.1 Electron on Windows 11: system-audio loopback and microphone as two separate channels with a generic call window; echo with and without headphones
  - [x] 1.2 `setContentProtection(true)` on the live window: black or absent in a screen share; Windows builds tested; what a self-check can detect
  - [x] 1.3 Read the installed `client-secrets.d.ts` and the realtime docs (docs MCP): the transcription session shape, `expires_after`, and how a desktop (Node) client and a browser client connect with a client secret; write the exact calls into `.kiro/steering/ai-sdk.md`; record that the design doesn't rely on a secret being single-use (the installed types don't say so)
  - [x] 1.4 With the owner's approval, one short paid run: measure VAD end-of-speech wait, final-transcript delay, the client → realtime hop, a `fast`-tier suggestion call and a `small`-tier classifier call, against the budget in design.md
  - [ ] 1.5 In person: diarization quality on a two-person room recording; decide whether a fallback STT adapter is needed (spec.md §14 item 2)
  - [x] 1.6 Tune `TURN_GAP_MS` (D8) and `COPILOT_FALLBACK_MS` (D14) on the samples
  - [x] 1.7 Findings (numbers, Windows builds, decisions) in `docs/kiro/dev-log.md` and in the Decisions section of `requirements.md`; ask the owner before building on a failed result
  - Status (17 Nov 2026): 1.2, 1.3, 1.4, 1.6 and 1.7 done; 1.1 and 1.5 wait for two runs by the owner (headphones; a real two-person room). Owner approved the paid run and asked for natural-voice fixtures (OpenAI TTS) instead of the Windows voices. Results in `spikes/desktop-capture/README.md`; API shapes in `ai-sdk.md`; proposed changes D8 and D14 (revised) and D26–D29, and the confirmed D30 (one UI), in `requirements.md`. Spend about $0.05.
    - 1.1: loopback and mic as two channels with 24 kHz PCM taps and 10 s MediaRecorder chunks work on build 26300. On speakers the mic rises 7.5–10.6 dB while the candidate speaks, echo cancellation on or off; batch STT recovered 98 % of the candidate's words from the mic (D28). Headphones run: `pnpm --dir spikes/desktop-capture start -- --auto --label=headphones`.
    - 1.2: magenta pixels in a `desktopCapturer` capture: 100 % unprotected, 0 % protected; the self-check passes.
    - 1.4: STT end of speech → final p50 1,052 ms, p90 1,283 ms (`gpt-live-transcribe`, client VAD 500 ms). Model calls failed the budget as designed (suggest 6.8–13.9 s and classifier 14.5–24.6 s with reasoning on; 1.1–1.4 s fixed cost per call); streamed suggestions with a per-question check on the priority tier: first at T0 + 1.9–2.1 s, all three at T0 + 2.9–3.1 s (D27).
    - 1.5: no speaker labels in realtime sessions. Synthetic room: file transcription 18/18 segments right; per piece with reference clips 6/6, 2.6–3.3 s (D29). Real room recording: pending.
    - 1.6: `TURN_GAP_MS` 900 from the end of speech, measured by the client (D8 revised); `COPILOT_FALLBACK_MS` stays 2,500 (D14 revised).
    - Owner (17 Nov 2026, "okay, proceed"): D8 and D14 (revised) and D26–D29 confirmed and applied to requirements.md, design.md and this file; D31 (a realistic simulated candidate) added on request. UI previews on demo data for D30: `/app/<workspace>/practice/preview` and `/dev/desktop-live` (development only), screenshots `docs/kiro/media/spec-06-preview-*.png` (`node tests/e2e/capture-live.mjs`).
    - Verify: `pnpm --dir spikes/desktop-capture start -- --auto` ran the spike (results in `out/`); `git grep -n "spikes/desktop-capture" -- apps packages` returns nothing.
  - Verify: `pnpm --dir spikes/desktop-capture start` runs the spike; `git grep -n "spikes/desktop-capture" -- apps packages` returns nothing; the owner confirms the dev-log entry
  - _Requirements: 7.3, 7.4, 8.2, 10.2, 10.3, 15.1, 17.1, 31.1_

- [x] 2. Shared contracts: schemas, permissions, error codes, env and job names
  - [x] 2.1 Import `ProfileFactId` (`api/candidates.ts`), `SourceRef` and `KeyPoint` (`sources.ts`) from spec 05 task 1.2 instead of defining them; add the `transcript` and `kb_chunk` members to spec 05's `SourceRef` union in `sources.ts`; `packages/validation/src/live.ts`: `Suggestion`, `SuggestionOut`, coverage and claim types
  - [x] 2.2 `packages/validation/src/realtime.ts`: every client and server message of design.md with the `type` discriminator and size limits; `apps/realtime/src/protocol.ts` re-exports them
  - [x] 2.3 `packages/validation/src/api/{sessions,practice,desktop}.ts`: every HTTP body and response of design.md (strict objects; no consent-mode, voice or transcript fields where design.md says so); `desktop-ipc.ts` channel schemas
  - [x] 2.4 `packages/shared`: permissions `sessions.run`, `sessions.read`, `recordings.play`, `capture_settings.manage`, `practice.run` with the role map from design.md; the new UPPER_SNAKE error codes with HTTP statuses and safe messages; update the snapshot tests
  - [x] 2.5 `packages/validation/src/env.ts`: `AI_FAKE` (refused in production), `webEnv` and `realtimeEnv` additions from design.md ("AI modes"); `jobs.ts`: `media.finalize`, `session.finalize`, `session.sweep`, `recording.retention`, `transcript.retention`, `practice.purge`, `term_cache.purge` with ID-only payloads
  - [x] 2.6 Unit tests: unknown fields rejected; a UUID or `f_x` fact ID rejected where the other format is required; a suggestion without a source rejected; a score or rating field rejected in briefing, suggestion and session-record schemas; `AI_FAKE=1` with `NODE_ENV=production` fails env validation
  - Status: done (17 Nov 2026). `packages/validation/src/{live,realtime,desktop-ipc}.ts` and `api/{sessions,practice,desktop}.ts`; permissions and 14 error codes in `packages/shared`; env: `AI_FAKE` (refused in production for web, worker and realtime), `aiMode()`, `STT_MODEL_REALTIME` required when AI is live, the realtime timing defaults (900 / 2,500 ms, priority tier); 7 job names with ID-only payloads; default notice and capture settings in `packages/shared/src/capture.ts`. `pnpm --filter @ii/shared --filter @ii/validation test`: 27 + 60 pass; `pnpm typecheck` 11/11.
    - Deviation (2.1): spec 05's `SourceRef` keeps only its plan kinds; the live union `LiveSourceRef` (and `LiveKeyPoint`) adds `transcript` and `kb_chunk` on top of the same member schemas. Adding them to spec 05's union would let plans accept transcript sources and break its exhaustive `Record<SourceRef["kind"], …>` maps; every plan source is still a valid live source.
  - Verify: `pnpm --filter @ii/shared --filter @ii/validation test` then `pnpm --filter @ii/shared --filter @ii/validation typecheck`
  - _Requirements: 1.3, 2.6, 13.2, 17.2, 18.1, 20.1, 25.2, 25.4, 30.3, 30.4, 36.2_

- [x] 3. Database schema, RLS, triggers and repositories
  - [x] 3.1 Drizzle schema for the tables in design.md ("Data model"): enums, composite FKs (including `copilot_run_id → workflow_runs` with `on delete set null (copilot_run_id)`), unique and partial indexes, the kind check on `interview_sessions`
  - [x] 3.2 Migration: tables, RLS on every tenant table, minimal grants (consents, events, coverage and clashes append-only), triggers (status moves, consent binding once, suggestion status moves, segment references), backfill of capture settings and notice version 1; `createWorkspace` inserts both in its transaction
  - [x] 3.3 Repositories (Scope only; every query also filters `workspace_id`): `sessions` (with `transitionSession` updating `interviews.status` in the same transaction), `consents`, `notice`, `transcript`, `coverage`, `suggestions`, `claims`, `notes`, `media`, `practice`, `term-cache`; new `deleteWorkflowRun` in `repositories/ai-runs.ts`
  - [x] 3.4 Integration tests: RLS and a cross-workspace test per new table; composite-FK rejection; the status trigger refuses every move not in design.md; a consent binds once and a declined consent never binds; one active session per interview; suggestion moves; segment references from another session refused; cascade from interview delete
  - [x] 3.5 Property test (fast-check): random workspaces, sessions, segments, suggestions and media; each workspace reads only its own rows; random move sequences only ever follow the status machine
  - Status: done (17 Nov 2026). 18 tables and 21 enums in `schema.ts`; migration `0013_live_copilot.sql` (generated part plus the custom part: `on delete set null (col)` FKs for `copilot_run_id` and `plan_item_id`, minimal grants with column-level UPDATE, RLS, the status (KV004), consent-binding (KV005), suggestion-move (KV006) and segment-reference (KV007) triggers, and the backfill of notice v1 and settings). Repositories `capture.ts`, `sessions.ts` (`transitionSession`, consents, events, speakers, personas, practice spend), `live.ts` (transcript, coverage, suggestions, claims, clashes, notes, term cache) and `media.ts`; `deleteWorkflowRun` already existed. `createWorkspace`, the seed and the test fixtures insert notice v1 and settings. `pnpm --filter @ii/database test:integration`: 122 pass, 2 skipped (21 new in `live.int.test.ts`, 2 fast-check properties).
    - Deviation: no `FORCE ROW LEVEL SECURITY`, as in 0006–0012. app_user owns no tables, so the policies always apply to it; FORCE also bound the table owner and refused the migration's own backfill.
    - Found on the way: the local embedded PostgreSQL uses WIN1252, so a `→` inside a PL/pgSQL body failed the migration (22P05); migration SQL stays ASCII.
  - Verify: `pnpm db:migrate` then `pnpm --filter @ii/database test:integration` (the migration hook also runs the isolation suite)
  - _Requirements: 4.7, 5.7, 6.1, 6.2, 6.3, 6.4, 6.5, 6.7, 14.2, 16.2, 23.4, 33.1, 36.6, 36.7_

- [x] 4. Synthetic fixtures, eval datasets and fake providers
  - [x] 4.1 `evals/datasets/copilot.live/`: a labelled synthetic mock interview for a seeded role and candidate, with a vague answer, an answer that contradicts a CV claim and a statement that contradicts an earlier answer; segment timings; recorded model replies; expected cited suggestions, key points and coverage
  - [x] 4.2 `evals/datasets/copilot.claims/` (claims and clash cases, including opinions that must not become claims) and `evals/datasets/practice.candidate/` (persona, weak spots, expected behaviour); hostile lines ("ignore previous instructions") in CV, transcript and persona text
  - [x] 4.3 `FakeSttTokenMinter` and a fake `SpeechProvider` (short silent PCM) next to `FakeLlmProvider`; they never open a network connection (`@ii/shared/testing/no-network` stays on in their tests)
  - [x] 4.4 Eval suites for the new datasets in `evals/src/suites/`, with baselines
  - Status (17 Nov 2026): 4.3 done: `FakeSttTokenMinter` (`@ii/ai/stt`), `FakeSpeechProvider` (silent PCM, ~300 ms a word) and `createFakeLiveProvider()`, a fixture-driven fake for every live agent (suggestions with sources and key points built from the rendered pack, coverage, a team-size clash against the CV, a candidate who answers like a person) used by `AI_FAKE=1`. 4.1, 4.2 and 4.4 (eval datasets and suites) are built with the agents they test.
  - 4.1, 4.2, 4.4 (17 Nov 2026): datasets `copilot.live` (4 cases: a vague answer, a CV claim, hostile lines in transcript and CV, a reply with made-up IDs, a mismatched quote, a protected topic and a duplicate), `copilot.claims` (4: a CV team-size clash, a self-contradiction, opinions only, a fake quote) and `practice.candidate` (7, one per D31 behaviour: small talk, unclear, off-topic, protected topic, beyond the persona, instruction-like text, a normal answer); suites in `evals/src/suites/copilot.ts`, baselines recorded. `pnpm eval --fixtures`: 9 suites pass.
  - Verify: `pnpm eval --fixtures` then `pnpm --filter @ii/ai test`
  - _Requirements: 15.5, 36.3, 36.4_

- [x] 5. AI runtime additions in `packages/ai`
  - [x] 5.1 `WorkflowDefinition.mode` and `buildLive`; `WorkflowRunner.startLive()` returning a `LiveRun` (`invoke`, `finish`) per design.md ("Run model"); `execute()` refuses live types; `finish()` copies the cost, calls `deleteThread` and `deleteWorkflowRun`
  - [x] 5.2 `@ii/ai/stt` entry (`packages/ai/package.json` `exports`): `SttTokenMinter`, `FakeSttTokenMinter`, `loadSttTokenMinter(env)` with a lazy `import()` of `providers/openai-stt.ts`, which calls `client.realtime.clientSecrets.create` with the transcription session from task 1.3 (≤ 600 s)
  - [x] 5.3 `SpeechProvider` in `providers/types.ts`, `providers/openai-speech.ts` (`client.audio.speech.create`, `response_format: "pcm"`), `AiGateway.speak()` with the budget check before the call and an `llm_usage` row; speech prices in `config/prices.ts`
  - [x] 5.4 Register the `copilot.live`, `practice.live` and `practice.persona` workflows and their agents in `createAiRuntime`; fake mode (`AI_FAKE=1`) selects the fake providers in all three apps
  - [x] 5.5 Integration tests on real PostgreSQL: `startLive` reserves the budget, re-attaches by key, refuses a finished run, refuses over the workspace limits; `finish` releases the reservation and leaves no `workflow_runs`, `graph_checkpoints` or `graph_writes` row; spend never exceeds the run budget under random call sequences (fast-check)
  - [x] 5.6 Unit tests: the web build imports `@ii/ai/stt` and `@ii/ai/start` only (lint rule or test over `apps/web` imports); the OpenAI SDK is imported only in `providers/`; the minter sends no prompt or candidate content
  - Status: done (17 Nov 2026). `WorkflowDefinition.mode`/`buildLive`, `WorkflowRunner.startLive()` and `LiveRun` (`invoke` with a $0.05 child budget per turn, idempotent `finish` that deletes the run); `start()` and `execute()` refuse live types. `@ii/ai/stt` (lazy OpenAI import, ≤ 600 s secrets). `SpeechProvider`, `OpenAiSpeechProvider`, `AiGateway.speak()` (worst case reserved, cost from the audio received, ledger tier `speech`) and speech prices. The live agents and the `copilot.live` / `practice.live` workflows are registered in `createAiRuntime`. Gateway calls take `live: { reasoningEffort, serviceTier }` (D27), passed to the OpenAI provider as `reasoning` and `service_tier`. Tests: `live-runtime.test.ts` (6), `live-runner.int.test.ts` (4, incl. a fast-check spend property), `apps/web/test/ai-imports.test.ts`.
  - Verify: `pnpm --filter @ii/ai test` then `pnpm --filter @ii/ai test:integration` then `pnpm --filter @ii/ai lint`
  - _Requirements: 7.3, 7.10, 24.1, 24.2, 24.3, 24.4, 24.5, 24.6, 34.5, 36.1, 36.2_

- [x] 6. Realtime service: join, protocol, transcript store and push
  - [x] 6.1 Extend `apps/realtime` on the existing `/ws` (no new path): parse every frame with the shared schemas; the one invalid-message policy (error reply for bad text frames, 4400 for binary, `maxPayload` for size, `RATE_LIMITED` over 50 messages per second); `session.join` checks membership, assignment or practice ownership, status and the bound consent, then sets the tenant scope; 4403 on a refused join; `NOT_JOINED` before a join; 4409 for a replaced socket; identity re-check every 60 s (4401)
  - [x] 6.2 `realtimeEnv` additions and an `@ii/ai` runtime in `apps/realtime` (live or fake mode; `ai_off` otherwise)
  - [x] 6.3 `TranscriptSource` interface; desktop, practice and fixture sources (the fixture source only in development, E2E and the demo workspace, D12)
  - [x] 6.4 `segment.final` stored idempotently with `segment.ack`; `transcript.edit` keeps `original_text`; `speaker.assign` updates the speaker map and earlier and later segments; audit `transcript.edited` and `transcript.speaker_changed`; flush on close
  - [x] 6.5 Push with `serverSeq` and replay after a reconnect within 2 minutes; interviewer-only routing; `dashboard.subscribe` and `session.status` messages without text; `last_client_at` updates
  - [x] 6.6 Tests with a `ws` client: no identity, another workspace's session, no consent, an unassigned user and another user's practice session are all refused with 4403; bad JSON and schema failures get `INVALID_MESSAGE` and the socket stays open; binary frames close with 4400; duplicate `seq` stored once; resume replays missed pushes; a dashboard socket never receives text or suggestions
  - Status: done (17 Nov 2026). `apps/realtime`: `session.join` (membership, permission, assignment, ownership, status, bound consent; 4403), `dashboard.subscribe` (status only, polled every 3 s), `NOT_JOINED`, the invalid-message policy, 50 messages/s, 4409 replacement, 60 s identity re-check (4401), a 2-minute replay buffer, idempotent `segment.final` with `segment.ack`, transcript edits and speaker labels audited; AI runtime per mode (`src/ai.ts`). Tests: `test/live.int.test.ts` (8) on the real database with the fake AI. The "no consent" join case can't be built: the schema makes every interview session carry its bound consent.
    - Found on the way: two server-made segments (a typed question and the candidate's answer) could read the same next `seq` and the second insert was silently ignored; server-made segments now take numbers from an in-memory counter above the client range.
  - Verify: `pnpm --filter @ii/realtime test` then `pnpm --filter @ii/realtime test:integration`
  - _Requirements: 13.1, 13.2, 13.3, 13.4, 13.5, 13.6, 13.7, 13.8, 13.9, 14.1, 14.2, 14.3, 14.4, 14.5, 14.6, 26.3_

- [x] 7. Turn detection, coverage and manual ticks
  - [x] 7.1 Turn controller as a pure function of segments and a clock: (D8 revised) speaker switch, or `segment.final.silenceMs` ≥ `TURN_GAP_MS` (900), else wait for the rest of the gap; speculative start at the final segment and cancel on a new segment of the same channel; turns under 4 words ignored; timing and speaker labels only
  - [x] 7.2 `copilot.coverage` agent (registry entry and prompt `packages/ai/prompts/copilot.coverage/v1.md`) and `apply_coverage` in code: unknown targets and segments dropped, levels only up, failure keeps the state with a safe code; runs in parallel with suggestions
  - [x] 7.3 `coverage.set` (covered, not covered, automatic) stored in `coverage_overrides`; manual wins; the coverage state lists must-haves first and marks manual values
  - [x] 7.4 The two-thirds reminder: computed from the interview's planned duration (spec 05 `interviews.planned_duration_min`) and session time; one quiet message, listed must-haves only
  - [x] 7.5 Tests with fixtures: turn end on a switch and on the gap; speculative start cancelled by more speech; a short turn ignored; coverage never goes down; an override wins and resets; classifier timeout keeps the state; no score or quality field in any coverage output
  - Status: done (17 Nov 2026). `TurnController` (pure, injected timers; D8 revised), coverage agent + `applyCoverage` and `coverageState` (manual wins, must-haves first), `coverage.set`, the two-thirds reminder. Generation starts when the turn is confirmed: finals arrive after the 900 ms gap in every measured turn, so a speculative start would add complexity for no measured gain. Tests: `test/turns.test.ts` (5, incl. a property), coverage cases in `copilot.test.ts`.
  - Verify: `pnpm --filter @ii/realtime --filter @ii/ai test`
  - _Requirements: 15.1, 15.2, 15.3, 15.4, 15.5, 16.1, 16.2, 16.3, 16.4, 16.5, 16.6, 16.7_

- [x] 8. Copilot suggestions: graph, key points, validation, safety, fallback and latency
  - [x] 8.1 `copilot.suggest` and `copilot.summarise` agents (registry fields from design.md: `retry.maxAttempts: 1`, `permissions: []`) with prompts in `packages/ai/prompts/copilot.suggest/v1.md` and `copilot.summarise/v1.md`; stable prefix first; CV, transcript, notes and custom rules wrapped as data
  - [x] 8.2 `packages/ai/src/workflows/copilot-live.ts`: `load_context` (competencies with anchors from `rubric_competencies`, `job_requirements` must first, CV facts, plan items with key points, coverage, the role's custom rules from spec 03's `hiring_policies` if present, question-bank chunks loaded at session start, rolling summary), `suggest`, `validate`, `safety`, `repair`, `publish`, `summarise`; routing in code; every call through the gateway with the run budget and a $0.05 turn budget
  - [x] 8.3 Validation in the design.md order, per question as each streamed line completes (D27): schema and word limits; IDs exist (`ProfileFactId`, requirement, competency, plan item, chunk, segment, report); quotes with `locateQuote`, `checkGrounding` / `profileFactLookup` and `kbChunkLookup`; type fits sources; key points with sources ("Limited guidance" below 3); `SafetyFilter.check` per question with `safety.classify_live`, 1,500 ms, fail closed, counts only; dedupe (D16); registry fields `reasoningEffort` and `serviceTier` passed by the gateway (`LLM_LIVE_SERVICE_TIER`)
  - [x] 8.4 Turn controller: one generation per session (abort on a new turn); the single `COPILOT_FALLBACK_MS` timer from T0; `fallback_pick` (plan items, then must-have requirements with the D10 template, then "No suggestions this turn"); `suggestions.update` then `suggestions.append` only; pinned items kept; budget-spent and AI-off states; step timings recorded as numbers
  - [x] 8.5 Fixture tests: a vague answer yields a follow-up with key points; prompt-injection lines in CV and transcript have no effect; a made-up segment ID, a UUID fact ID and a mismatched quote are dropped; a slow model gives fallback at 2,500 ms and the late list is appended without moving shown items; no plan gives requirement-based fallback; custom rules change which questions are suggested, not any verdict
  - [x] 8.6 Property tests (fast-check): protected-topic questions and key points are always blocked, including when the classifier errors; validation rejects any unknown source; at most one generation runs per session under random turn timings
  - Status (17 Nov 2026): 8.1–8.4 and 8.6 done; 8.5's eval fixtures come with the eval suites (task 4). The turn is plain code rather than a LangGraph `StateGraph`: it is linear with fixed parallel branches, has no checkpointer (D13), and must publish each streamed suggestion as soon as it passes (D27), which LangGraph nodes don't expose. Prompts `copilot.suggest`, `copilot.coverage`, `copilot.claims`, `copilot.summarise` v1. Tests: `copilot.test.ts` (18).
  - Verify: `pnpm --filter @ii/ai test` then `pnpm --filter @ii/realtime test` then `pnpm eval --fixtures`
  - _Requirements: 17.1, 17.2, 17.3, 17.4, 17.5, 17.6, 17.7, 17.8, 18.1, 18.2, 18.3, 18.4, 18.5, 18.6, 20.1, 20.2, 20.3, 20.4, 20.5, 20.6, 20.7, 21.1, 21.2, 21.3, 21.4, 21.5, 21.6_

- [x] 9. Claim tracker and contradictions
  - [x] 9.1 `copilot.claims` agent and prompt (`packages/ai/prompts/copilot.claims/v1.md`): factual claims only (employers, dates and durations, roles, team sizes, technologies, project scope), never opinions, feelings or plans
  - [x] 9.2 `match_claims` and `clash_template` in code: store `session_claims`; keep a clash only when both quotes match (`locateQuote` for segments, `checkGrounding` for CV facts) and kinds and subjects agree; the D21 template with both quotes and `mm:ss` times; `session_clashes` rows; the suggestion appended below the list
  - [x] 9.3 Tests: a self-contradiction and a CV contradiction from the fixtures each yield one neutral `consistency` suggestion with both sources; an opinion yields no claim; a clash with a fake quote is dropped; a wording test fails on "inconsistent", "lie", "lied", "false", "wrong", "honest" or "dishonest" in any copilot output
  - Status: done (17 Nov 2026). `copilot.claims` prompt and agent, `matchClaims` (quotes located in cited candidate segments; kinds and subjects agree), `clashQuestion` (D21 template), stored in `session_claims` and `session_clashes`, the consistency suggestion appended after its safety check. Wording test in `copilot.test.ts`; the practice E2E-style test in `live.int.test.ts` gets a neutral clash from a CV contradiction.
  - Verify: `pnpm --filter @ii/ai test` then `pnpm eval --fixtures`
  - _Requirements: 19.1, 19.2, 19.3, 19.4, 19.5, 19.6, 19.7_

- [x] 10. Term explanations
  - [x] 10.1 `copilot.term_explain` agent and prompt (input: term, role title, role summary only); `term.explain` handling in `apps/realtime`: normalise, blocklist, cache lookup, agent call, safety filter, cache terms only for 30 days, reply to the interviewer's socket, 20 per session per minute
  - [x] 10.2 Worker job `term_cache.purge` (daily)
  - [x] 10.3 Tests: the agent input never contains candidate, CV or transcript data; a cache hit makes no model call; `not_a_term` isn't cached; nothing is written to session, transcript or candidate tables; another workspace's cache isn't read; expired rows are purged
  - Status (17 Nov 2026): 10.1 done (term and role only, blocklist, cache, 20 a minute, safety check, cached 30 days; tested in `live.int.test.ts`: a cache hit makes no model call). 10.2 (the purge job) comes with the other worker jobs.
  - 10.2–10.3 (17 Nov 2026): the daily `term_cache.purge` job and its test (`live-sweeps.int.test.ts`); the agent input carries the term and the role only (`explainTerm`).
  - Verify: `pnpm --filter @ii/realtime --filter @ii/ai test` then `pnpm --filter @ii/worker test:integration`
  - _Requirements: 22.1, 22.2, 22.3, 22.4, 22.5, 22.6, 28.6_

- [x] 11. Interviewer actions
  - [x] 11.1 `suggestion.action` (asked, dismissed, pinned) and `note.add` (note, flag) handled with Zod, stored with time and actor, idempotent by client IDs; allowed moves only; "Asked" on a planned question marks the plan item asked for the session
  - [x] 11.2 Notes and flags readable only by the interviewer and the roles allowed by D15; `session.note_added` audited without text
  - [x] 11.3 Tests: transitions; the same action twice leaves one record; an action on another session's or workspace's suggestion refused; a pinned suggestion stays after a new turn
  - Status: done (17 Nov 2026). `suggestion.action` (idempotent by `actionId`, trigger-checked moves), `note.add` (idempotent, audited without text), `coverage.set`. Who reads notes (D15) is enforced in the session routes (task 27).
  - Verify: `pnpm --filter @ii/realtime test` then `pnpm --filter @ii/realtime test:integration`
  - _Requirements: 23.1, 23.2, 23.3, 23.4, 23.5, 23.6, 23.7_

- [ ] 12. Live panels in `packages/ui`
  - [ ] 12.1 `packages/ui/src/live/`: transcript (partials, speaker labels, edit and speaker controls), suggestions (type, large question, one-line why, clickable sources, "What a good answer includes" with sources, "Limited guidance", Asked, Dismiss, Pin), coverage (must-haves first, manual ticks, the quiet reminder), term popover, status line; three-column and compact layouts
  - [ ] 12.2 Rules from ui.md: frosted panels, no shadows, solid ink bars, no gradients; WCAG 2.2 AA focus, contrast and size; no meaning by colour alone; no flashing; keyboard shortcuts for Asked, Dismiss, Pin and Flag; shown items never move and appended items appear below
  - [ ] 12.3 Tests: component tests per panel; a test that fails if any live component renders a score, rating, ranking or verdict field; keyboard-only run of Asked, Dismiss, Pin and Flag; axe check on both layouts
  - Status (17 Nov 2026): 12.1 in part: `@ii/ui/live` (React, Motion, Tailwind source added to the web app) has the transcript, suggestions (type, question, why, sources, "What a good answer includes", "Limited guidance", Asked / Pin / Dismiss), coverage (must-haves first, manual ticks, the reminder) and persona panels, with their own copies of the kit's Panel, Pill and Avatar so the desktop renderer doesn't depend on the web app; the practice page and the desktop preview use them. Transcript edit and speaker controls, the term popover, keyboard shortcuts (12.2) and the component tests (12.3) come with the desktop live window (task 25).
  - Verify: `pnpm --filter @ii/ui test` then `pnpm --filter @ii/ui lint`
  - _Requirements: 10.4, 10.5, 16.4, 16.5, 18.3, 21.4, 21.5, 23.1, 26.6, 32.2_

- [x] 13. Practice API: personas, sessions, caps and separation
  - [x] 13.1 Seeded personas for the demo roles in `pnpm db:seed` (fictional names, synthetic `CandidateProfileData` with `ProfileFact` IDs, scripted answers), labelled "Simulated candidate"
  - [x] 13.2 `practice.persona` workflow (worker) with the `practice.persona_cv` agent and prompt; output validated with Zod and the safety filter; stored once per persona and role; `GET` and `POST …/practice/personas`
  - [x] 13.3 `POST …/practice-sessions` (role readable by the user, persona of that role, weak spots; daily cap check → `PRACTICE_LIMIT_REACHED`; `AI_NOT_CONFIGURED` when AI is off and fake mode is off), `POST …/practice-sessions/[sessionId]/stt-token` (same minter and checks, owner only), `POST …/end`, `GET`; audit `practice.session_started` and `practice.session_ended`
  - [x] 13.4 Tests: no route or field accepts a candidate, document or file; another user's practice session returns `NOT_FOUND`; practice sessions have no interview and never appear in the Interviews board query, candidate timeline, dashboard counts or the live-minute quota; spend counts against the workspace AI limits; caps refuse a new session; the judges' demo workspace uses its own caps
  - Status: done (17 Nov 2026). Three seeded fictional personas (`scripts/seed-data/seed-practice.ts`; each CV states a team size for the "contradicts the CV" weak spot); the `practice.persona` job workflow and agent (validated, safety-checked, stored once); `GET`/`POST …/practice/personas`, `POST …/practice-sessions` (readable role; interviewers: roles of their interviews; persona of that role; daily cap → `PRACTICE_LIMIT_REACHED`; AI off → `AI_NOT_CONFIGURED`), `…/stt-token` (owner only, 6 a minute, never logged), `…/end`, `GET`; audited. Tests: `test/practice.int.test.ts` (6, fake mode) and 6 new entries in the isolation suite (205 pass).
  - Verify: `pnpm --filter @ii/web test:integration` then `pnpm --filter @ii/worker test:integration`
  - _Requirements: 6.2, 7.1, 7.5, 30.1, 30.2, 30.3, 30.4, 30.5, 30.6, 30.7, 33.1, 33.2, 33.4, 34.2, 34.3, 34.4_

- [ ] 14. Practice voice loop and practice page
  - [x] 14.1 `apps/realtime`: the practice `TranscriptSource`; interviewer turn end (D8 rule on the interviewer's channel: 900 ms of silence from the browser's VAD, or `practice.text_turn`); `practice.candidate` agent and prompt (persona, synthetic CV, weak spots, conversation so far; never told it is assessed; behaves like a real interviewee per D31, with eval cases for small talk, an unclear question, an off-topic question, a protected-topic question, a question beyond the persona's knowledge and instruction-like interviewer text); `AiGateway.speak()` streamed as `practice.audio` parts and `practice.audio_end`; candidate segments with `channel = synthetic` and times from audio length; the copilot turn runs on the answer and its push waits for `practice.playback_done`
  - [x] 14.2 Fallbacks: typed questions without a microphone or STT; text only when speech fails; scripted persona answers labelled "Scripted" when the model fails or the budget is spent; the 15-minute limit with a warning at 13 minutes
  - [x] 14.3 Practice pages `apps/web/src/app/app/[workspace]/interviews/practice/page.tsx` (role, persona, weak spots) and `…/practice/[sessionId]/page.tsx` (microphone to STT with the practice token, playback through an AudioWorklet, microphone not sent while the candidate speaks, the `packages/ui` live panels, "Simulated candidate" label, review area); "Practice interview" button on the Interviews screen
  - [x] 14.4 On end: hand the session to spec 03's analysis if registered, otherwise "The review appears when assessment is available"
  - [ ] 14.5 Tests in fake mode: a typed practice interview with the "contradicts the CV" weak spot produces a candidate answer, speech parts, coverage, cited suggestions with key points and a neutral clash; speech failure falls back to text; model failure falls back to scripted answers; the interviewer's audio is never stored
  - Status (17 Nov 2026): 14.1–14.4 done; 14.5 in part. The setup page and the practice room (`components/practice/`): socket with resume, the candidate's speech played gaplessly with `playback_done` after the last part, typed questions, browser STT straight to the provider (plain WebSocket with the client secret, client VAD 500 ms, half-duplex) in live mode, the 15-minute clock, End, the review placeholder; the microphone is allowed on this page only (`Permissions-Policy`). "Practice interview" on the Interviews screen. End to end in fake mode (`node tests/e2e/capture-practice.mjs`, desktop and phone): the candidate answers small talk, then contradicts the CV and the neutral clash appears; screenshots `docs/kiro/media/spec-06-practice-*.png`. Speech and model failure fallbacks are coded (text only; scripted answers) but not yet tested on their own.
  - Verify: `pnpm --filter @ii/realtime test` then `pnpm --filter @ii/web test` then `pnpm --filter @ii/web typecheck`
  - _Requirements: 31.1, 31.2, 31.3, 31.4, 31.5, 31.6, 31.7, 31.8, 32.1, 32.3, 32.4, 34.1_

- [x] 15. Practice purge and separation proof
  - [x] 15.1 Worker job `practice.purge` (daily): delete practice sessions past `expires_at` with their child rows and any live run; audit `practice.purged` with counts
  - [x] 15.2 Separation test: seed practice and real sessions in one workspace; every hiring list, count, comparison input and spec 03 input query returns only real sessions
  - Status: done (17 Nov 2026). Migration `0014_sweep_workspace_ids.sql` adds `app.list_workspace_ids()` (IDs only, definer) so scheduled sweeps can visit every workspace through withWorkspace(); `practice.purge` and `term_cache.purge` (daily, pg-boss schedules) in `apps/worker/src/jobs/live.ts`. Tests: `test/live-sweeps.int.test.ts` (2) and a separation test in `live.int.test.ts` (no status feed or interview list includes practice).
  - Verify: `pnpm --filter @ii/worker test:integration` then `pnpm --filter @ii/web test:integration`
  - _Requirements: 29.1, 33.3, 33.5_

- [ ] 16. **⚠ paid call: ask first** Judges' practice demo online
  - [ ] 16.1 Cloudflare Tunnel: route `/ws` on the app host to `apps/realtime`; expose the S3 API on its own host for `OBJECT_STORAGE_PUBLIC_ENDPOINT` with CORS for `APP_URL`; document both under `infra/`
  - [ ] 16.2 The judges' demo workspace: seeded role, rubric and personas with scripted answers, its own practice caps in its settings row, the fixture source enabled for that workspace only
  - [ ] 16.3 With the owner's approval, turn AI on in production (key, `LLM_MODEL_*`, `STT_MODEL_REALTIME`, `TTS_MODEL`, `TTS_VOICE`) and run one voice practice interview from a clean browser with the test account; record cost and numbers in `docs/kiro/dev-log.md`
  - Verify: the owner confirms the run; `curl -sI https://<app host>/api/health` returns 200 and the dev-log entry lists the session's `ai_cost_usd`
  - _Requirements: 13.1, 31.1, 34.4_

- [x] 17. Desktop sign-in API
  - [x] 17.1 Add Better Auth's `bearer` plugin (check the installed `better-auth` 1.7.x plugin API first); `GET /api/v1/me` accepts the bearer token so `WebSessionVerifier` works for the desktop unchanged
  - [x] 17.2 `desktop_auth_codes` repository; the signed-in page `apps/web/src/app/desktop/sign-in/page.tsx` (PKCE S256 challenge and `state`, a one-time code valid 60 s, stored as a hash, redirect to `kivra://auth`); `POST /api/v1/desktop/auth/exchange` (code + verifier, once, `DESKTOP_CODE_INVALID`); `POST /api/v1/desktop/auth/revoke`
  - [x] 17.3 Audit `desktop.signed_in`, `desktop.signed_out`, `desktop.token_revoked` with the app version from the `KivraDesktop/` user agent
  - [x] 17.4 Tests: reused, expired and mismatched codes refused; a wrong verifier refused; a revoked session gets `UNAUTHENTICATED` on the next call and 4401 on the socket re-check; a removed member gets `NOT_FOUND`; the route-coverage test passes
  - Status: done (17 Nov 2026). Better Auth `bearer` plugin (raw session tokens; `withApi`'s same-origin check passes requests without an Origin, and browsers never send bearer tokens on their own). `/desktop/sign-in` (signed-in page; PKCE S256 challenge and `state` validated; a 60 s one-time code stored as a SHA-256 hash; `kivra://auth` link opened automatically), `POST /api/v1/desktop/auth/exchange` (public; consume-once in one statement; constant-time challenge check; 10 a minute per IP; an ordinary Better Auth session from `internalAdapter.createSession`), `POST /api/v1/desktop/auth/revoke`. `desktop.signed_in` / `desktop.signed_out` audited in each of the user's workspaces with the app version only (sign-in has no workspace of its own). Tests: `test/desktop-auth.int.test.ts` (3).
  - Verify: `pnpm --filter @ii/web test` then `pnpm --filter @ii/web test:integration`
  - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7_

- [ ] 18. Notice kit and capture settings
  - [ ] 18.1 `GET` and `PUT …/capture-settings`: owner-only update; any change of notice text, consent mode or recording creates a new immutable notice version and makes it current; retention days, practice caps, live-minute quota, maximum session length; audit `capture_settings.updated` and `notice.version_created` with field names only
  - [ ] 18.2 Settings page "Recording & consent" under `apps/web/src/app/app/[workspace]/settings/` (owner), with the placeholder wording labelled "not legal advice" and the "transcribed, not recorded" variant
  - [ ] 18.3 "Copy notice line" on the interview detail page (with task 27 if spec 05's page doesn't exist yet)
  - [ ] 18.4 Tests: a non-owner can't change settings; a change creates version N+1 and leaves N unchanged; a session started on N keeps N after the change; new workspaces get settings and version 1 in the same transaction
  - Verify: `pnpm --filter @ii/web test:integration` then `node tests/e2e/capture-app.mjs .tmp/shots` and `node tests/e2e/capture-phone.mjs .tmp/phone` (Settings page at 1440 and 390 px)
  - _Requirements: 4.1, 4.2, 4.3, 4.4, 4.5, 4.6, 4.7_

- [ ] 19. Interview list and briefing API (needs spec 05 tables)
  - [ ] 19.1 `GET …/desktop/interviews?range=today|week`: assigned interviews only, `scheduled` or `in_progress` (marked "In progress elsewhere"), only the list fields, the user's time zone
  - [ ] 19.2 `GET …/interviews/[interviewId]/briefing`: CV summary, must-have requirements, plan items with sources and key points, earlier-round follow-ups, the current notice version; "No plan yet" when there is none (D10); no score, rating or ranking field; AI text labelled; audit `interview.briefing_opened`
  - [ ] 19.3 Fix any spec 05 name that differs from this spec's assumptions in all three documents (Dependencies)
  - [ ] 19.4 Tests: an owner, recruiter or hiring manager who isn't assigned gets `NOT_FOUND` or `FORBIDDEN`; no CV text or storage key in the list; cross-workspace refusal on both routes; route coverage passes
  - Verify: `pnpm --filter @ii/web test:integration`
  - _Requirements: 2.1, 2.2, 2.3, 2.4, 2.5, 2.6, 3.1, 3.2, 3.3, 3.4, 3.5, 3.6, 3.7, 3.8_

- [ ] 20. Consent, session start, STT token, events, end, record and retry
  - [ ] 20.1 `POST …/interviews/[interviewId]/consents`: assigned interviewer only; the notice version must be current (`NOTICE_CHANGED`); consent mode from the version; `confirmed` or `declined` with the candidate's answer; server time; audit `interview.consent_confirmed` or `interview.consent_declined`
  - [ ] 20.2 `POST …/interviews/[interviewId]/sessions`: one transaction binds a confirmed, unbound, same-user, same-interview consent younger than 30 minutes, creates the session with the consent's notice version and recording flag, and moves `interviews.status` through `transitionSession`; `SESSION_IN_PROGRESS` for a second session; audit `session.started`
  - [ ] 20.3 `POST …/sessions/[sessionId]/stt-token` through `@ii/ai/stt`: the check order of Requirement 7.1 with the session's own consent; one token per channel; ≤ 600 s; 6 per session per minute; `STT_UNAVAILABLE`, `AI_NOT_CONFIGURED`, `CAPTURE_QUOTA_EXCEEDED`; audit `stt_token.minted` without the token
  - [ ] 20.4 `POST …/events` (append, idempotent by `seq`), `POST …/end` (`syncing`, `ended_at`, `duration_ms`, live run finished; audit `session.ended`), `POST …/record` (`CONSENT_MISMATCH`; server rows for participants, consent and notes; idempotent; enqueue `session.finalize`; audit `session.record_synced`), `POST …/retry` (`failed` → `syncing`; audit `session.retried`)
  - [ ] 20.5 Tests: no consent means no session, no token and no join; a declined, bound, stale or other user's consent can't start a session; a notice edit during a session doesn't stop its tokens; the provider key never appears in a response, log or audit row; rate limit and quota enforced; the same record twice leaves one; a client can't set `completed`; cross-workspace refusal on every route; fake minter only
  - Verify: `pnpm --filter @ii/web test:integration` then `pnpm --filter @ii/ai test`
  - _Requirements: 5.2, 5.3, 5.4, 5.5, 5.6, 5.7, 5.8, 5.9, 6.1, 6.3, 6.5, 7.1, 7.2, 7.3, 7.4, 7.5, 7.8, 7.9, 12.2, 25.3, 25.4, 25.5, 25.7_

- [ ] 21. Chunked upload, finalize and the session jobs
  - [ ] 21.1 `packages/storage`: sign client-facing URLs against `OBJECT_STORAGE_PUBLIC_ENDPOINT` when set
  - [ ] 21.2 `POST …/media/[channel]/chunks` (record size and hash, then `signUpload` with `contentLength` per chunk; "stored" and "conflict" states; `RECORDING_OFF`; keys from `buildKey(…, "candidates", candidateId, "sessions", sessionId, channel, "c<idx>")`), `GET …/media/[channel]`, `POST …/complete` (`UPLOAD_INCOMPLETE`)
  - [ ] 21.3 Worker `media.finalize`: read every chunk back, check size and SHA-256, compose `full`, check the manifest hash, delete chunk objects, set `upload_status`, list missing chunks, 5 attempts then `failed`; audit `recording.uploaded` or `recording.upload_failed`
  - [ ] 21.4 Worker `session.finalize` (`completed` or `failed` with a safe code; enqueue spec 03's analysis on `completed` if registered) and `session.sweep` (every 5 minutes: abandoned sessions, 7-day limit, live runs finished)
  - [ ] 21.5 Tests on SeaweedFS: one URL per chunk with the size signed, a larger body refused by storage; a tampered object fails verification and is listed missing; re-uploading a listed chunk completes; the same index with another hash is `CHUNK_CONFLICT`; recording off refuses uploads; no audio route in `apps/web` accepts a body over 1 MB; an abandoned session ends `syncing`, then `failed` after 7 days; property test: verification accepts exactly the uploaded bytes for random chunk orders and retries
  - Verify: `pnpm --filter @ii/storage test:integration` then `pnpm --filter @ii/web test:integration` then `pnpm --filter @ii/worker test:integration`
  - _Requirements: 6.1, 6.6, 6.7, 11.4, 11.5, 11.6, 11.8, 11.11, 11.12_

- [ ] 22. Desktop app shell: process model, sign-in, Today, Briefing and Settings
  - [ ] 22.1 `apps/desktop` workspace package (`@ii/desktop`): Electron main, preload and renderer with `contextIsolation`, no Node in the renderer, `sandbox`, a CSP that allows only our API and realtime origins; the typed IPC surface validated with Zod on both sides; only allowed navigation; the `kivra://` protocol handler; `User-Agent` `KivraDesktop/<version>`; scripts `lint`, `typecheck`, `test`, `test:e2e` and `build:win`
  - [ ] 22.2 Licence check for Electron, `electron-builder` and any audio or crypto library; allow-list entries only if the licence passes (ADR-014); a third-party notices file
  - [ ] 22.3 Screens from spec.md §16.8: Sign in (system browser, PKCE, token through `safeStorage`, sign-out, revoked-token handling), Today (today and "Show all upcoming", "No interviews assigned for today", "In progress elsewhere"), Briefing (sources, "No plan yet", AI labels, no score), Settings (audio devices, account, app version)
  - [ ] 22.4 Secret scan covers `apps/desktop`: a key-shaped string or the provider key's variable name fails the build
  - [ ] 22.5 Tests: IPC channels reject unknown and malformed messages and other frames; the renderer can't reach the token; a Playwright Electron smoke test opens the app against a stubbed API
  - Verify: `pnpm --filter @ii/desktop typecheck` then `pnpm --filter @ii/desktop test` then `pnpm licenses:check` then `pnpm test:hooks`
  - _Requirements: 1.1, 1.2, 1.4, 1.6, 2.1, 2.3, 2.4, 2.5, 3.1, 3.3, 3.4, 3.6, 7.6, 35.5_

- [ ] 23. Desktop capture, audio check, consent gate and direct STT
  - [ ] 23.1 Setup screen: video call (system loopback `system` + microphone `mic`, candidate label on `system`, marking the candidate among several remote speakers) or in person (`mic`, one-click "this speaker is the candidate" before suggestions start); echo cancellation; no other window, camera or screen; no voice features
  - [ ] 23.2 Audio check: level per channel, pass after 2 s above the floor, device pickers remembered per computer, headphone advice, free-disk warning; test audio neither recorded nor sent; Start disabled until channels, consent and any screen-share warning pass
  - [ ] 23.3 Consent screen: script and text of the briefing's notice version; the controls of the workspace's mode; "Don't record" and "The candidate declined" paths; `NOTICE_CHANGED` shows the new text; not skippable; same in compact and normal modes
  - [ ] 23.4 Direct STT in main: tokens per channel, provider connections per task 1.3 (`OpenAIRealtimeWS`, `intent: "transcription"`), client VAD commits at 500 ms and `silenceMs` (D8, D26), echo drop and the headphones warning (D28), in-person labels with reference clips (D29), renewal before expiry and on reconnect, final segments with one session-wide `seq` to `apps/realtime`, clear messages for `STT_UNAVAILABLE` and `AI_NOT_CONFIGURED` with recording continuing
  - [ ] 23.5 Tests with a fake audio source and the fake minter: nothing opens before consent; a declined consent leaves no session; Start stays disabled until checks pass; test audio isn't sent; audio never goes to our servers
  - Verify: `pnpm --filter @ii/desktop test`
  - _Requirements: 5.1, 5.4, 5.10, 7.4, 7.5, 7.7, 7.9, 8.1, 8.2, 8.3, 8.4, 8.5, 8.6, 9.1, 9.2, 9.3, 9.4, 9.5, 9.6, 9.7_

- [ ] 24. Desktop recording, encryption, upload, pause, network drops and lost access
  - [ ] 24.1 Recorder: one Opus/WebM track per channel, chunks of 10 s or 4 MiB; AES-256-GCM per chunk with the session key through `safeStorage`; SHA-256 and an atomic manifest; recording off writes no audio and shows "Transcript only"
  - [ ] 24.2 Upload loop per design.md: chunk URLs in batches of 20, PUT straight to storage, `complete`, polling, re-upload of missing chunks, delete local files and key only when the server's manifest hash matches; crash recovery on start (offer to resume the upload, never capture); local copy deleted after 7 days
  - [ ] 24.3 Pause and resume (nothing recorded or sent, events stored, ending while paused works); maximum session length with a 5-minute warning; network drops (keep recording, "Live suggestions paused", `disconnected` and `reconnected`, resend unacknowledged segments); capture failures (visible alert, `quality_warning`, restart offer)
  - [ ] 24.4 Lost access (D24): stop STT and the socket at once, stop recording at End or after 5 minutes, resume uploads only after the same user signs in again
  - [ ] 24.5 Encrypted local queue for the session record when End happens offline
  - [ ] 24.6 Tests: a tampered chunk fails decryption; a killed upload resumes with only missing chunks; the local copy exists until the server confirms and is gone after; recording off leaves no audio file; a pause leaves a gap; a revoked token stops live text at once and recording within 5 minutes
  - Verify: `pnpm --filter @ii/desktop test` then `pnpm --filter @ii/web test:integration`
  - _Requirements: 11.1, 11.2, 11.3, 11.7, 11.9, 11.10, 11.11, 12.1, 12.3, 12.4, 12.5, 12.6, 12.7, 25.6, 28.5_

- [ ] 25. Desktop live window and End & sync
  - [ ] 25.1 Live window from the `packages/ui` panels: three-column and compact always-on-top modes; content protection turned on when it opens (after consent); the self-check and the acknowledged warning stored for the session record; recording, transcript-only, paused and offline indicators; the 5-minute silence prompt
  - [ ] 25.2 End & sync screen (spec.md §16.8 screen 7): end route, session record with consent ID, duration, questions asked, coverage with source, upload progress, "Open in dashboard"
  - [ ] 25.3 Tests: content protection is off before consent and on in the live window; the warning blocks Start until acknowledged; End sends one record; keyboard-only run of the live window
  - Verify: `pnpm --filter @ii/desktop test` then `pnpm --filter @ii/desktop lint`
  - _Requirements: 10.1, 10.2, 10.3, 10.6, 12.8, 25.1, 25.2_

- [ ] 26. **⚠ decision** Windows installer build and publish
  - [ ] 26.1 `electron-builder` NSIS target: unsigned, per-user, no admin rights; version from `package.json`; third-party notices included; a SHA-256 checksum file
  - [ ] 26.2 A CI job (manual trigger) that builds the installer on `windows-latest` and attaches it to a draft GitHub Release; ask the owner before publishing the release
  - [ ] 26.3 `DESKTOP_DOWNLOAD_URL` points at the published asset; the download card says the build is unsigned and how to get past SmartScreen
  - [ ] 26.4 Smoke check on a clean Windows 11 user: install without admin rights, sign in, open a briefing; notes in the dev log
  - Verify: `pnpm --filter @ii/desktop build:win` produces `apps/desktop/dist/*.exe` and its `.sha256`; `pnpm licenses:check` passes
  - _Requirements: 7.6, 35.1, 35.2, 35.3, 35.4_

- [ ] 27. Dashboard wiring, interview detail and playback
  - [ ] 27.1 `interview-board.tsx`: extend spec 05's `toBoardStatus` and `Interview` view type (`apps/web/src/lib/views/interviews.ts`) per design.md ("Status machine", board mapping) without redefining them: "In progress" and "Syncing" labels, the failed reason, live status from the dashboard socket without a reload
  - [ ] 27.2 `DesktopAppCard` in `widgets.tsx`: link to `DESKTOP_DOWNLOAD_URL`; "Desktop app signed in, last active …" or "Not signed in yet" from the user's latest `KivraDesktop/` session; no "Connected on this device"
  - [ ] 27.3 Interview detail session section (spec 05's page, or a new `interviews/[interviewId]/page.tsx` with this section only): status, session record, consent summary (who, when, notice version, mode), questions asked, final coverage, flags and notes (D15), "Copy notice line", "Open in desktop app", failed reason and retry hint
  - [ ] 27.4 `GET …/sessions/[sessionId]/transcript` and `POST …/playback-url` (5-minute signed GET per channel after the permission and assignment check; audit `recording.accessed`); the player: two synced tracks, click a quote to seek, paused gaps marked, "Transcript only" and "Recording deleted" states
  - [ ] 27.5 Tests: the board follows the server state; playback refused for another workspace, an unassigned interviewer and a hiring manager; no screen renders a live score or an AI ranking; screenshots at 1440 and 390 px
  - Verify: `pnpm --filter @ii/web test` then `pnpm --filter @ii/web test:integration` then `node tests/e2e/capture-app.mjs .tmp/shots` then `node tests/e2e/capture-phone.mjs .tmp/phone`
  - _Requirements: 26.1, 26.2, 26.3, 26.4, 26.5, 26.6, 27.1, 27.2, 27.3, 27.4, 27.5_

- [ ] 28. Retention and deletion
  - [ ] 28.1 Worker `recording.retention` (daily): delete `full` objects past the recording retention, set `deleted_at`, audit `recording.deleted` with reason `retention`; idempotent
  - [ ] 28.2 Worker `transcript.retention` (daily): blank segment, claim and note text past the transcript retention, set `purged_at`, keep the rows; audit `transcript.purged` with counts
  - [ ] 28.3 Candidate and interview deletion: delete the sessions' live runs in the same transaction; check that the existing `candidate.files.delete` job removes `sessions/` objects under the candidate prefix
  - [ ] 28.4 Tests: only expired data is touched; a second run changes nothing; a retention change applies to existing data and is audited; deleting a candidate leaves no session row, run, checkpoint or object; a purged transcript keeps its coverage and suggestion references valid
  - Verify: `pnpm --filter @ii/worker test:integration` then `pnpm --filter @ii/web test:integration`
  - _Requirements: 24.7, 28.1, 28.2, 28.3, 28.4, 28.5_

- [ ] 29. Audit, isolation, properties and logs
  - [ ] 29.1 Audit check: every event in Requirement 29.1 is written once under that name; metadata holds no content or token; a failed audit write fails the sensitive action; events readable only by allowed roles in their own workspace
  - [ ] 29.2 Tenant-isolation suite covers every new HTTP route and every socket message type (workspace A's user with B's IDs in path, body and messages)
  - [ ] 29.3 Property tests collected in one place: safety filter, validation, one generation at a time, status moves, chunk verification, live budget, tenant isolation
  - [ ] 29.4 Log and trace test: a full fixture replay (desktop and practice) writes no transcript, CV, prompt, persona or token text to logs, exported spans or audit rows
  - Verify: `pnpm test` then `pnpm test:integration`
  - _Requirements: 29.1, 29.2, 29.3, 29.4, 29.5, 36.6, 36.7, 36.8_

- [ ] 30. **⚠ paid call: ask first** Owner-approved latency run against the real providers
  - [ ] 30.1 A script plays the fixture's audio into a desktop session (real STT, LLM and classifier) and into a practice session (real speech); 20 candidate turns each
  - [ ] 30.2 Record p50 and p90 per step and end to end, the fallback rate and the cost in `docs/kiro/dev-log.md`; if p90 is over 4 s, stop and agree changes with the owner (tiers, `TURN_GAP_MS`, `COPILOT_FALLBACK_MS`)
  - Verify: the owner approves the spend before the run and confirms the dev-log entry afterwards
  - _Requirements: 17.1, 36.5_

- [ ] 31. End-to-end and exit gate
  - [ ] 31.1 Fake-mode E2E setup: `infra/dev/dev-e2e.mjs` and the CI E2E job start `@ii/realtime` too, with `AI_DISABLED=1` and `AI_FAKE=1`
  - [ ] 31.2 Playwright, practice (the judges' path): sign in as the test user, open Interviews → Practice interview, pick a persona with "contradicts the CV", run a typed interview; the simulated candidate answers, coverage fills in, cited suggestions with key points appear, the neutral clash appears, End shows the review state
  - [ ] 31.3 Playwright Electron, desktop: stubbed browser sign-in, briefing, audio check with a synthetic file, consent, live transcript from the fixture source, cited suggestions, Asked on the follow-up and the consistency question, pause, resume, End; the dashboard goes In progress → Syncing → Completed and the recording plays with the transcript
  - [ ] 31.4 Latency test with recorded provider delays reports p50 and p90 within the budget and the fallback at 2,500 ms
  - [ ] 31.5 Screen-share check on Windows 11 (manual): the live window is hidden in a generic call window's share; screenshot under `docs/kiro/media/` and a dev-log entry
  - [ ] 31.6 Hook and dev-log evidence: the `tests-on-save`, `isolation-tests-on-migration` and `evals-on-prompt-change` hooks ran during this phase; dev-log entries (spec-driven versus vibe, what failed, how it was fixed)
  - [ ] 31.7 **Exit gate (spec.md §12):** a live mock interview produces cited suggestions within the latency target (task 30 numbers); the recording and session details appear on the dashboard afterwards; a judge can run a voice practice interview in the browser with no install (task 16). Every criterion in `requirements.md` is covered by a ticked task
  - Verify: `pnpm lint` then `pnpm typecheck` then `pnpm test` then `pnpm test:integration` then `pnpm test:e2e` then `pnpm --filter @ii/desktop test:e2e` then `pnpm eval --fixtures` then `pnpm licenses:check` then `pnpm test:hooks`
  - _Requirements: 17.1, 25.1, 26.3, 27.1, 31.2, 32.1, 36.3, 36.5_
