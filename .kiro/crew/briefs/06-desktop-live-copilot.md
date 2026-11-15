# Crew task: write spec 06 — Desktop app and live copilot (Phase 3)

## Where to work (read this first)

The repository is at **`D:\kivra-crew\06-desktop-live-copilot`**: a git worktree of the Kivra repo on branch `kirocrew/spec-06-desktop-live-copilot`. **Every path in this brief is relative to that folder.** Read from it, write the spec there, and run `git` with `-C D:\kivra-crew\06-desktop-live-copilot`. It is not empty: it has `docs/`, `.kiro/`, `apps/`, `packages/`. Don't use `D:\kivra-crew` itself or any other folder, and don't touch `D:\kivra-crew\05-interview-prep` (another task works there).

## Goal

Write the Kiro spec for roadmap Phase 3 ("Desktop app + live copilot") of Kivra, in `.kiro/specs/06-desktop-live-copilot/`: `requirements.md`, `design.md`, `tasks.md`. **Write documents only. Don't change any code, config, migration or other spec.**

Exit gate (docs/product/spec.md §12): "Live mock interview produces cited suggestions within the latency target; recording and session details appear on the dashboard afterwards."

## Read first (sources of truth)

- `docs/product/spec.md`: §4 D (Run the interview in the desktop app), §5 M5 (FR-501 to FR-520) and M9 (FR-901, FR-902, FR-906, FR-907), §6 (live copilot design, realtime pipeline, latency targets, live UI), §8 Live data model, §9 (provider interfaces, suggestion output schema), §10, §11, §13 demo plan, §16.8 (desktop app screens).
- `docs/product/agents.md`: the live copilot agent.
- `docs/architecture/decisions.md`: ADR-004, 006, 007, 009 (STT direct from the desktop with short-lived tokens), 012 (Electron), 013, 020 (candidate notice and consent).
- Steering in `.kiro/steering/`: all files, especially `architecture.md`, `ai-sdk.md` (realtime client-secret call), `safety-and-privacy.md`, `ui.md`.
- The finished spec 04 `.kiro/specs/04-roles-and-candidates/` as the **format model**.
- Spec 02 `.kiro/specs/02-ai-engine/` for the AI engine (gateway, registries, WorkflowRunner, safety filter, budgets).
- Existing code to build on, not to change: `apps/realtime/` (the `ws` service skeleton and its session auth), `packages/ai/src/` (gateway, safety, runtime), `packages/storage/`, `packages/database/src/schema/`, `apps/web/src/components/app/interview-board.tsx` and `widgets` (DesktopAppCard).
- Assume spec 05 (interview prep: interviews, assigned interviewers, interview plan) is being written in parallel. Depend on its entities by name (`interviews`, `interview_participants`, `interview_plans`) and say so in a "Dependencies" section; don't define them again.

## What the spec must cover

- A **capture spike** as the first task (spec.md §6.1): Electron system-audio loopback and window content protection on Windows 11, and end-to-end latency with OpenAI realtime transcription. Its findings can change later tasks; mark it **⚠ decision**.
- `apps/desktop` (Electron + React + TypeScript, Windows first): sign-in through the browser with the same account, today's assigned interviews, briefing, capture mode + audio check, the **consent gate** (capture can't start without it; record who, when, notice version, consent mode), local encrypted recording with resumable chunked upload and checksum, pause/resume (paused periods not recorded or transcribed), network drops, session record sync, compact always-on-top window excluded from screen capture where supported.
- STT: `POST /stt-token` minted only for an authorised, consented session; audio goes direct from the desktop to OpenAI, never through our servers; no long-lived key on the client.
- `apps/realtime`: final segments in, tenant check, transcript store, turn detector, copilot graph through the AI gateway, suggestion validation (schema, source IDs exist, quotes match, safety filter, fail closed), coverage updates, debounce, fallback to planned questions, push to the desktop; dashboard live status (Scheduled → In progress → Syncing → Completed / Failed).
- Interviewer actions (asked, dismiss, pin, note, flag) with timestamps; recording playback in the web app synced with the transcript (FR-518); retention settings and audit.
- Testing without paid providers: fake STT and LLM providers, a recorded synthetic transcript fixture that can be "played into" live mode (spec.md §13), latency measurement, cross-workspace tests on HTTP and WebSocket, property tests for the safety filter and suggestion validation.

Out of scope: batch re-transcription and post-interview assessment (spec 03), macOS build, browser-capture fallback, multi-interviewer sessions (P1).

## Format rules

- `requirements.md`: Introduction (with sources as `#[[file:…]]` references), Dependencies, Exit gate, Out of scope, "Decisions recorded in this spec" (D1, D2… marked _Pending product-owner confirmation_ where it is a product choice), then numbered Requirements, each with a user story and numbered EARS acceptance criteria ("WHEN … THE SYSTEM SHALL …", "IF … THEN …", "THE … SHALL …").
- `design.md`: component diagram (desktop / realtime / web / worker / storage / OpenAI), data model (tables, columns, RLS, composite FKs), HTTP routes and WebSocket message schemas (Zod-level detail), the copilot graph and agent registry entry (tier, prompt id, output schema, budgets, latency budget), desktop process model (main / preload / renderer, IPC surface, context isolation), local encryption and upload protocol, error codes, testing strategy, and risks.
- `tasks.md`: numbered tasks with `- [ ]` sub-tasks, each ending with a "Verify:" line (exact commands) and `_Requirements: x.y_`. Task 0 is **⚠ decision** for owner decisions; task 1 is the spike. Then realtime + API → desktop shell → capture/consent → copilot → sync/dashboard → E2E + exit gate. Smallest complete vertical slices.
- Plain, direct English; no marketing words. Match spec 04's level of detail.

## Done when

The three files exist, every task references requirement IDs, every requirement has at least one task, and the last task is the exit gate. Commit them on your branch with message `docs(spec): 06 desktop app and live copilot (requirements, design, tasks)`. End with a short report: files written, open decisions, and anything in the sources that was contradictory or unclear.
