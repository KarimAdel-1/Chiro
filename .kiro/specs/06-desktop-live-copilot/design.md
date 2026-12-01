# Design: Desktop App, Live Copilot & Practice Interviews (Phase 3)

> **Later changes:** this design is the one that was built. Later decisions are listed in `requirements.md` ("Later changes") and noted where they apply below: D32 (every window hidden from screen sharing), D35 (latency), D36 and ADR-031 (in-person speaker labels), ADR-032 (final transcript from the recording), D40 in `docs/architecture/decisions.md` (no download link), ADR-036 (live words as soon as they're heard) and the VPS deploy. This spec's D37 to D39 are not the decisions with those numbers in `docs/architecture/decisions.md`.

## Overview

Audio goes from the client straight to OpenAI (ADR-009) and recording chunks go straight to private storage. Only text, small JSON bodies and status reach our servers.

```
  apps/desktop (Electron, Windows)              browser: practice page (apps/web)
  main: capture, encrypt, chunk, upload,        mic → STT (client secret), plays the
  STT sockets, realtime socket                  simulated candidate's speech
  renderer: list, briefing, consent, live UI    live panels from packages/ui
     │        │            │         │               │           │
     │ REST   │ audio WSS  │ text    │ PUT chunk     │ audio     │ text + speech frames
     │        ▼ (token)    ▼ WSS /ws ▼ (presigned)   ▼ (token)   ▼ WSS /ws
     │   ┌──────────┐  ┌──────────────────┐  ┌─────────────────┐
     │   │ OpenAI   │  │  apps/realtime   │  │ SeaweedFS (S3)  │
     │   │ realtime │  │  join, segments, │  │ private bucket  │
     │   │ STT      │  │  turns, copilot  │  └────────▲────────┘
     │   └──────────┘  │  live run, push  │           │ read back, verify,
     ▼                 └───┬──────────┬───┘           │ compose, signed GET
  ┌──────────────┐  status │          │ LLM + speech  │
  │  apps/web    │◄────────┘          ▼ AI gateway    │
  │  UI + /api/v1│                 (spec 02) → OpenAI │
  └──────┬───────┘                                    │
         ▼                                            │
  ┌─────────────────────────────┐   ┌─────────────────┴──────────┐
  │ PostgreSQL 17 + RLS         │◄──│ apps/worker (pg-boss)      │
  │ sessions, segments, media,  │   │ media.finalize, session.*, │
  │ workflow_runs, llm_usage    │   │ retention, practice.purge  │
  └─────────────────────────────┘   └────────────────────────────┘
```

| Part            | Job in this phase                                                                                                                                                                                |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/desktop`  | Sign-in, interview list, briefing, setup and audio check, consent gate, capture, local encrypted recording, chunk upload, live window, End & sync, settings. No business rules.                  |
| `apps/realtime` | `/ws`: identity at upgrade, `session.join` checks, final segments, turn detection, the copilot live run, validation, push, interviewer actions, term explanations, the practice candidate.       |
| `apps/web`      | `/api/v1` routes (`withApi`), STT tokens (`@ii/ai/stt`), consent, sessions, chunk URLs, session record, playback URLs, settings, practice pages, Interviews screen wiring.                       |
| `apps/worker`   | `media.finalize`, `session.finalize`, `session.sweep`, retention jobs, `practice.purge`, `term_cache.purge`, the `practice.persona` workflow, the existing `candidate.files.delete`.             |
| `packages/ai`   | `WorkflowRunner.startLive()`, the `copilot.live` and `practice.live` workflows, agents and prompts, `@ii/ai/stt`, a speech provider and `AiGateway.speak()`, fake STT and speech providers.      |
| `packages/*`    | `database` (schema, repositories, RLS, status function), `validation` (HTTP, socket and IPC schemas, env), `shared` (permissions, error codes), `storage` (public endpoint), `ui` (live panels). |

**Trust boundaries.** Desktop and browser are untrusted. Every REST call and socket message is authenticated, authorised (membership, permission, assignment or practice ownership, consent), validated with Zod and scoped to one workspace before any write. CV, transcript, notes and persona text are data, never instructions.

**Build order** (tasks.md): shared contracts and schema → AI runtime additions → realtime and the copilot core → practice in the browser (the judges' path, demoable early) → desktop app → dashboard wiring, retention, Windows installer → exit gate.

## Status machine

`interview_sessions.status` and the `interviews.status` values this spec writes move together, in one repository function `transitionSession(scope, sessionId, to, { code?, reason? })`. A trigger on `interview_sessions` refuses every other move.

| Move (session)                              | `interviews.status` (same transaction) | Only writer                                                                                      |
| ------------------------------------------- | -------------------------------------- | ------------------------------------------------------------------------------------------------ |
| created `in_progress` (interview)           | `scheduled` → `in_progress`            | `apps/web` start route, after binding the consent                                                |
| created `in_progress` (practice)            | none                                   | `apps/web` practice start route                                                                  |
| `in_progress` → `syncing` (interview)       | `in_progress` → `syncing`              | `apps/web` end route; `session.sweep` (no client contact for 10 min, `ended_reason = abandoned`) |
| `in_progress` → `completed` (practice only) | none                                   | `apps/web` practice end route; `apps/realtime` time limit; `session.sweep`                       |
| `syncing` → `completed`                     | `syncing` → `completed`                | `session.finalize` job: record stored and every recorded channel `complete` (or recording off)   |
| `syncing` → `failed`                        | `syncing` → `failed`                   | `session.finalize` (uploads failed after retries); `session.sweep` (nothing for 7 days)          |
| `failed` → `syncing`                        | `failed` → `syncing`                   | `apps/web` retry route (the interviewer still holds the local copy)                              |

- Every move out of `in_progress` also finishes the live run (Requirement 24.6) if it is still open.
- `completed` enqueues spec 03's analysis in the same transaction when spec 03 has registered it.
- A partial unique index allows at most one session per interview in `in_progress` or `syncing` (`SESSION_IN_PROGRESS`).
- **Board mapping**: spec 05 owns the one mapping function, `toBoardStatus` in `apps/web/src/lib/views/interviews.ts`, and the `Interview` view type (moved there from `apps/web/src/lib/demo/app-data.ts`). It implements this mapping: `scheduled` → `"scheduled"`; `in_progress`, `syncing` → `"live"`; `completed` → `"awaiting_review"` until spec 03 approves a report, then `"completed"`; `failed` → `"failed"`; `cancelled` → hidden from the board. The board's Upcoming tab shows `scheduled` and `live`; Awaiting review shows `awaiting_review` and `failed`. This spec extends that function and type (labels "In progress" or "Syncing", the failed reason, live updates) and doesn't redefine them.

## Consent flow

```
briefing (current notice version N) ──► consent screen (script and text of N)
  ├─ "I told the candidate" / "The candidate agreed"
  │    ─► POST consents { noticeVersionId: N, outcome: confirmed, candidateAgreement }
  │       server: N must be current (else NOTICE_CHANGED); consent_mode copied from N; row inserted, unbound
  │    ─► POST sessions { consentId, captureMode, … }
  │       one transaction: consent confirmed, same interview, same user, unbound, < 30 min old
  │       → UPDATE interview_consents SET session_id = :new WHERE id = :consentId AND session_id IS NULL
  │       → insert session (notice_version_id = N, recording_enabled from N) → transitionSession
  └─ "Don't record" / "The candidate declined" ─► POST consents { outcome: declined } → audited, no capture
later: STT tokens, realtime join and the session record check the session's own consent_id,
       never the workspace's current notice version
```

## Data model

Conventions as in specs 01–04: `id uuid pk default gen_random_uuid()`, `workspace_id uuid not null → workspaces on delete cascade`, `created_at`, UTC timestamps, `unique (workspace_id, id)` as the target of composite FKs, RLS `workspace_id = app.current_workspace_id()` with `ENABLE` and `FORCE ROW LEVEL SECURITY` and `WITH CHECK`, minimal grants for `app_user`. Enums are `pgEnum` in `packages/database/src/schema.ts`. Spec 05 owns `interviews`, `interview_participants` and `interview_plans`; this spec references `(workspace_id, interview_id)`.

```
desktop_auth_codes           not tenant-owned (like the Better Auth tables)
                             code_hash text pk, user_id → users, code_challenge text, expires_at, used_at?
                             grants: SELECT, INSERT, UPDATE (used_at); rows older than a day are deleted on insert

notice_versions              workspace_id, id, version int, invitation_line, notice_text, read_aloud_script,
                             consent_mode enum(notice_only|explicit_agreement), recording_enabled bool,
                             created_by → users;  unique (workspace_id, version);  grants: SELECT, INSERT

workspace_capture_settings   workspace_id pk → workspaces
                             current_notice_version_id → notice_versions (workspace_id, id)
                             recording_retention_days int default 90, transcript_retention_days int default 365,
                             practice_retention_days int default 7, practice_session_cap_usd default 0.50,
                             practice_daily_cap_usd default 3, live_minutes_quota_month int?,
                             session_max_minutes int default 120;  grants: SELECT, INSERT, UPDATE

interview_consents           workspace_id, id, interview_id → interviews (workspace_id, id)
                             notice_version_id → notice_versions, consent_mode enum (copied from the version)
                             outcome enum(confirmed|declined), candidate_agreement enum(agreed|declined|not_asked)
                             recorded_by → users, recorded_at timestamptz default now()   -- server time
                             session_id uuid? unique                                      -- bound once
                             check: explicit_agreement and confirmed ⇒ agreed; notice_only ⇒ not_asked
                             trigger: the only UPDATE is session_id null → value, for outcome = confirmed
                             grants: SELECT, INSERT, UPDATE (session_id)

interview_sessions           workspace_id, id, kind enum(interview|practice)
                             interview_id? → interviews;  consent_id? unique → interview_consents
                             notice_version_id? → notice_versions;  recording_enabled bool not null
                             practice_role_id? → job_roles;  practice_rubric_version_id? → rubric_versions
                             practice_persona_id? → practice_personas;  practice_weak_spots jsonb?
                             check: kind = interview ⇔ interview_id, consent_id, notice_version_id set and
                                    practice_* null; kind = practice ⇔ the reverse and recording_enabled = false
                             started_by → users;  capture_mode enum(video_call|in_person|browser)
                             status enum(in_progress|syncing|completed|failed);  failure_code text?
                             ended_reason enum(ended|abandoned|time_limit|max_duration|access_lost)?
                             scheduled_start?, actual_started_at not null, ended_at?, duration_ms?, last_client_at
                             copilot_run_id uuid? → workflow_runs (workspace_id, id) on delete set null (copilot_run_id)
                             ai_cost_usd numeric default 0;  rolling_summary text?, summary_through_seq int?
                             app_version, device_info jsonb (os, arch), audio_quality jsonb (counts, codes)
                             screen_share_warning_acknowledged bool?, questions_asked int?, final_coverage jsonb?
                             record_synced_at?, expires_at? (practice), text_purged_at?
                             unique index (workspace_id, interview_id) where status in ('in_progress', 'syncing')
                             trigger: allowed status moves only (Status machine)

session_events               (workspace_id, session_id) → interview_sessions; seq int, at_ms int,
                             type enum(started|paused|resumed|disconnected|reconnected|quality_warning|
                                       capture_stopped|capture_restarted|ended), code text?
                             unique (session_id, seq);  grants: SELECT, INSERT

session_speakers             (workspace_id, session_id); speaker text, role enum(interviewer|candidate|other),
                             set_by → users?;  pk (session_id, speaker);  grants: SELECT, INSERT, UPDATE (role, set_by)

transcript_segments          (workspace_id, session_id); id, seq int, channel enum(mic|system|synthetic),
                             start_ms, end_ms, speaker text, text text?, original_text text?, confidence real?,
                             edited_by?, edited_at?, purged_at?
                             unique (session_id, seq);  index (session_id, start_ms)
                             grants: SELECT, INSERT, UPDATE (text, original_text, edited_by, edited_at, purged_at)

coverage_events              (workspace_id, session_id); turn_seq, target_type enum(competency|requirement|claim),
                             target_id text, level enum(touched|covered), segment_ids uuid[] (same session, trigger)
                             grants: SELECT, INSERT

coverage_overrides           (workspace_id, session_id); target_type, target_id, state enum(covered|not_covered),
                             set_by → users, set_at;  pk (session_id, target_type, target_id)
                             grants: SELECT, INSERT, UPDATE, DELETE (delete = back to automatic)

suggested_questions          (workspace_id, session_id); id, turn_seq, type enum(follow_up|verify_claim|cover_gap|
                             consistency|planned), question, why, key_points jsonb (KeyPoint[]), targets jsonb,
                             sources jsonb (SourceRef[], ≥ 1), priority smallint check (1..3),
                             origin enum(model|repair|claims|fallback_plan|fallback_requirement),
                             plan_item_id uuid? → interview_plan_items (workspace_id, id)
                               on delete set null (plan_item_id)                         -- spec 05
                             status enum(shown|asked|dismissed|pinned) default shown, shown_at, acted_at?, acted_by?,
                             action_id uuid? unique                                       -- idempotent actions
                             trigger: shown → asked|dismissed|pinned, pinned → asked|dismissed
                             grants: SELECT, INSERT, UPDATE (status, acted_at, acted_by, action_id)

session_claims               (workspace_id, session_id); id, turn_seq, kind enum(employer|role_title|date|duration|
                             team_size|technology|project_scope), subject text (≤ 120), value text (≤ 200),
                             quote text, segment_ids uuid[], at_ms, purged_at?
                             grants: SELECT, INSERT, UPDATE (subject, value, quote, purged_at; retention only)

session_clashes              (workspace_id, session_id); id, claim_id → session_claims,
                             other_claim_id? → session_claims, profile_fact_id text? (ProfileFact ID format),
                             suggestion_id? → suggested_questions
                             check: exactly one of other_claim_id, profile_fact_id;  grants: SELECT, INSERT

session_notes                (workspace_id, session_id); id (client-generated), kind enum(note|flag), at_ms,
                             text text? (≤ 1000), author_id → users, purged_at?
                             grants: SELECT, INSERT, UPDATE (text, purged_at)

media_assets                 (workspace_id, session_id); id, channel enum(mic|system), mime text, storage_key text,
                             chunk_count int?, size_bytes bigint?, duration_ms int?, manifest_sha256 text?,
                             upload_status enum(uploading|complete|failed), failure_code?, finalize_attempts int default 0,
                             deleted_at?, delete_reason?;  unique (session_id, channel)

media_chunks                 (workspace_id, media_asset_id) → media_assets; idx int, size_bytes int, sha256 text,
                             verified_at?;  pk (media_asset_id, idx)

term_explanations            workspace_id, role_id → job_roles, term_norm text, text text, agent_version int,
                             expires_at;  pk (workspace_id, role_id, term_norm)       -- no session, no candidate

practice_personas            workspace_id, id, role_id → job_roles, name, seniority, background, strengths text[],
                             gaps text[], profile jsonb (CandidateProfileData, synthetic), scripted_answers jsonb,
                             origin enum(seed|generated), created_by?;  unique (workspace_id, role_id, name)
```

### Keys, constraints and integrity

- **Composite FKs** on every child to `(workspace_id, id)` of its parent, so no row can point into another workspace. `interview_sessions` references `interviews`, `interview_consents`, `notice_versions`, `job_roles`, `rubric_versions`, `practice_personas` and `workflow_runs` this way.
- **Cascades.** `interviews` → consents, sessions and every session child. Candidate deletion reaches interviews through applications (spec 05). `practice.purge` deletes practice sessions directly. The delete services also delete the sessions' live runs (`workflow_runs` rows) in the same transaction, so `graph_checkpoints` and `graph_writes` cascade and `llm_usage.workflow_run_id` is cleared, as today.
- **Segment references.** A constraint trigger rejects entries of `coverage_events.segment_ids` and `session_claims.segment_ids` that aren't segments of the same session. The service checks `suggested_questions.sources` the same way before insert.
- **Practice is unreachable from hiring data by construction:** practice sessions have no `interview_id`, and every hiring read (Interviews board, candidate timeline, dashboard, spec 03 inputs) joins through `interviews`. Usage counts filter `kind = 'interview'`.
- **No content in safe columns.** `failure_code`, `code`, `device_info` and `audio_quality` hold codes and counts. No column holds voice, tone, pace or pause measures.

### Row-level security and access

- Every tenant table above has the workspace policy, `FORCE ROW LEVEL SECURITY` and `WITH CHECK`. `apps/realtime` sets `app.current_workspace_id` from the joined session (through `withWorkspace`) before any query, one transaction per batch.
- Service rules on top of RLS (spec 04 pattern): interviewers read and write only sessions of interviews they are assigned to; owners and recruiters read all interview sessions; hiring managers read status and the session record only (D15); a practice session is readable only by `started_by`.
- Tenant-isolation suite: a cross-workspace test per new table, route and socket message type, plus a fast-check property over random workspaces.

### Migration

One additive migration (enums, tables, triggers, RLS, grants) with a backfill of `workspace_capture_settings` and notice version 1 for existing workspaces; `createWorkspace` inserts both in its transaction. Demo personas are inserted by `pnpm db:seed` only.

## HTTP interfaces

All routes use `withApi` (authenticate → params → membership → permission → body → `withWorkspace`). Workspace routes live under `apps/web/src/app/api/v1/workspaces/[workspaceId]/…` with `workspaceParams`. Bodies are JSON and stay well under the 1 MB cap; audio never goes through `apps/web`. Schemas live in `packages/validation/src/api/sessions.ts`, `practice.ts` and `desktop.ts`, imported by the desktop app too. Desktop calls send `Authorization: Bearer <token>` (Better Auth `bearer` plugin, D1) and a `User-Agent` starting `ChiroDesktop/`.

**New permissions** (`packages/shared/src/permissions.ts`):

- `sessions.run`: owner, recruiter, interviewer; the service also requires assignment.
- `sessions.read`: owner, recruiter, interviewer (assigned), hiring manager (status and record only).
- `recordings.play`: owner, recruiter, interviewer (assigned).
- `capture_settings.manage`: owner.
- `practice.run`: all four roles, for roles they can read (interviewers: roles of interviews assigned to them).

Workspace routes below are relative to `/api/v1/workspaces/[workspaceId]`.

| Route                                                 | Permission                                  | Purpose                                                                   | Reqs   |
| ----------------------------------------------------- | ------------------------------------------- | ------------------------------------------------------------------------- | ------ |
| page `/desktop/sign-in` (browser)                     | signed in                                   | Create a one-time code for the PKCE challenge, redirect to `chiro://auth` | 1      |
| `POST /api/v1/desktop/auth/exchange`                  | public                                      | Code + verifier → Better Auth session token                               | 1      |
| `POST /api/v1/desktop/auth/revoke`                    | authenticated                               | Revoke the current desktop session                                        | 1      |
| `DELETE /api/v1/desktop/sessions`                     | authenticated                               | Sign out every desktop session of the user (added in task 29.1)           | 1, 29  |
| `GET /desktop/interviews?range=today\|week`           | `sessions.run`                              | Assigned interviews                                                       | 2      |
| `GET /interviews/[interviewId]/briefing`              | `sessions.run`                              | CV summary, requirements, plan, follow-ups, current notice version        | 3, 4   |
| `POST /interviews/[interviewId]/consents`             | `sessions.run`                              | Record `confirmed` or `declined`                                          | 5      |
| `POST /interviews/[interviewId]/sessions`             | `sessions.run`                              | Bind the consent, create the session `in_progress`                        | 5, 6   |
| `POST /sessions/[sessionId]/stt-token`                | `sessions.run`                              | One client secret for one channel                                         | 7      |
| `POST /sessions/[sessionId]/events`                   | `sessions.run`                              | Append pause, resume, disconnect, quality events (≤ 100)                  | 12     |
| `POST /sessions/[sessionId]/media/[channel]/chunks`   | `sessions.run`                              | Up to 20 chunk descriptors → presigned PUT URLs or "stored"               | 11     |
| `GET /sessions/[sessionId]/media/[channel]`           | `sessions.run`                              | Upload state: verified, missing, manifest hash                            | 11     |
| `POST /sessions/[sessionId]/media/[channel]/complete` | `sessions.run`                              | Manifest; enqueue `media.finalize`                                        | 11     |
| `POST /sessions/[sessionId]/end`                      | `sessions.run`                              | `in_progress` → `syncing`                                                 | 6, 25  |
| `POST /sessions/[sessionId]/record`                   | `sessions.run`                              | Session record (idempotent by session); enqueue `session.finalize`        | 25     |
| `POST /sessions/[sessionId]/retry`                    | `sessions.run`                              | `failed` → `syncing`                                                      | 6      |
| `GET /sessions/[sessionId]`                           | `sessions.read`                             | Status, record, events, consent summary (no text)                         | 26     |
| `GET /sessions/[sessionId]/transcript`                | `recordings.play`                           | Segments, flags and notes for playback                                    | 27     |
| `POST /sessions/[sessionId]/playback-url`             | `recordings.play`                           | 5-minute signed GET for one channel; audited                              | 27     |
| `GET`, `PUT /capture-settings`                        | `workspace.read`, `capture_settings.manage` | Read (consent screen, Settings); owner update                             | 4      |
| `GET /practice/personas?roleId=`                      | `practice.run`                              | Personas for a role                                                       | 30     |
| `POST /practice/personas`                             | `practice.run`                              | Start the `practice.persona` workflow for a role                          | 30     |
| `POST /practice-sessions`                             | `practice.run`                              | Start a practice session (caps checked)                                   | 30, 34 |
| `POST /practice-sessions/[sessionId]/stt-token`       | `practice.run`                              | Client secret for the browser microphone                                  | 31     |
| `POST /practice-sessions/[sessionId]/end`             | `practice.run`                              | `in_progress` → `completed`                                               | 6, 32  |
| `GET /practice-sessions/[sessionId]`                  | `practice.run`                              | Own practice session, transcript, review status                           | 32, 33 |

**Rules for every route**

- A role without the permission gets `FORBIDDEN` from `withApi`. A role with it that isn't assigned to the interview (or doesn't own the practice session) gets `NOT_FOUND`, like another workspace's ID.
- Rate limits: `stt-token` 6 per session per minute; chunk URLs 20 requests per second per session (`RATE_LIMITED` with `retryAfterMs`).
- Writes are idempotent by natural key: session ID for the record, `(channel, idx)` for chunks, `(sessionId, seq)` for events.
- No response carries a storage key as a field, a permanent URL or a provider key. Signed URLs are short-lived and signed against `OBJECT_STORAGE_PUBLIC_ENDPOINT` (new optional env, falling back to `OBJECT_STORAGE_ENDPOINT`), the host desktops and browsers can reach.

### Key schemas (`packages/validation`)

```ts
// Owned by spec 05 (rev 2, task 1.2); imported here, not redefined:
// - packages/validation/src/api/candidates.ts: ProfileFactId (ProfileFact.id uses it)
// - packages/validation/src/sources.ts: SourceRef and KeyPoint. Spec 05's members:
//     cv { factId: ProfileFactId, quote ≤ 400, charStart?, charEnd? }   (strict)
//     requirement { requirementId: uuid }                                // job_requirements.id
//     competency { competencyId: uuid, anchorLevel? }                    // rubric_competencies.id
//     plan_item { planItemId: uuid }                                     // interview_plan_items.id
//     previous_report { reportId: uuid }
//   KeyPoint { text ≤ 160 characters (≤ 25 words, checked in code), sources: SourceRef[1..3] }
// This spec adds two members to the same SourceRef union in sources.ts:
const transcriptSource = z.strictObject({
  kind: z.literal("transcript"),
  segmentIds: z.array(z.uuid()).min(1).max(10),
  quote: z.string().max(400),
  atMs: z.number().int().min(0),
});
const kbChunkSource = z.strictObject({
  kind: z.literal("kb_chunk"),
  chunkId: z.uuid(),
  quote: z.string().max(400),
});

// packages/validation/src/live.ts (shared by web, realtime, desktop and packages/ui)
import { KeyPoint, SourceRef } from "./sources";
export const Suggestion = z.strictObject({
  type: z.enum(["follow_up", "verify_claim", "cover_gap", "consistency", "planned"]),
  question: z.string().min(1).max(300), // ≤ 30 words, checked in code
  why: z.string().min(1).max(200), // ≤ 20 words, checked in code
  targets: z.array(z.string().max(64)).max(5),
  sources: z.array(SourceRef).min(1).max(5),
  keyPoints: z.array(KeyPoint).max(4), // 3–4 expected; fewer → "Limited guidance"
  priority: z.union([z.literal(1), z.literal(2), z.literal(3)]),
});

// packages/validation/src/api/sessions.ts (selected)
export const ConsentBody = z.strictObject({
  noticeVersionId: z.uuid(), // must be the current version, else NOTICE_CHANGED
  outcome: z.enum(["confirmed", "declined"]),
  candidateAgreement: z.enum(["agreed", "declined"]).optional(), // explicit agreement only
}); // the consent mode comes from the notice version, never from the body
export const StartSessionBody = z.strictObject({
  consentId: z.uuid(),
  captureMode: z.enum(["video_call", "in_person"]),
  appVersion: z.string().max(32),
  device: z.strictObject({ os: z.string().max(32), arch: z.string().max(16) }),
});
export const SttTokenBody = z.strictObject({ channel: z.enum(["mic", "system"]) });
export const ChunkUrlsBody = z.strictObject({
  chunks: z
    .array(
      z.strictObject({
        idx: z.number().int().min(0).max(100_000),
        sizeBytes: z
          .number()
          .int()
          .min(1)
          .max(4 * 1024 * 1024),
        sha256: z.string().regex(/^[a-f0-9]{64}$/),
      }),
    )
    .min(1)
    .max(20),
});
export const MediaCompleteBody = z.strictObject({
  chunkCount: z.number().int().min(1),
  sizeBytes: z.number().int().min(1),
  durationMs: z.number().int().min(1),
  manifestSha256: z.string().regex(/^[a-f0-9]{64}$/), // SHA-256 over the ordered chunk hashes
});
export const SessionRecordBody = z.strictObject({
  consentId: z.uuid(), // must equal the session's bound consent, else CONSENT_MISMATCH
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime(),
  durationMs: z.number().int().min(0),
  captureMode: z.enum(["video_call", "in_person"]),
  pauses: z.array(z.strictObject({ fromMs: z.number().int(), toMs: z.number().int() })).max(200),
  reconnects: z.number().int().min(0),
  audioQuality: z.strictObject({
    warnings: z.number().int().min(0),
    codes: z.array(z.string().max(40)).max(20),
  }),
  screenShareWarningAcknowledged: z.boolean().nullable(),
  questionsAsked: z.number().int().min(0),
  finalCoverage: z
    .array(
      z.strictObject({
        targetType: z.enum(["competency", "requirement", "claim"]),
        targetId: z.string().max(64),
        level: z.enum(["not_covered", "touched", "covered"]),
        source: z.enum(["ai", "manual"]),
      }),
    )
    .max(200),
  flags: z.number().int().min(0),
  notes: z.number().int().min(0),
  appVersion: z.string().max(32),
}); // no field for transcript text, audio, voice, tone, pace or pause measures

// packages/validation/src/api/practice.ts (selected)
export const StartPracticeBody = z.strictObject({
  roleId: z.uuid(),
  personaId: z.uuid(),
  weakSpots: z
    .array(
      z.discriminatedUnion("kind", [
        z.strictObject({ kind: z.literal("vague_answer") }),
        z.strictObject({ kind: z.literal("cv_contradiction") }),
        z.strictObject({ kind: z.literal("self_contradiction") }),
        z.strictObject({ kind: z.literal("unknown_requirement"), requirementId: z.uuid() }),
      ]),
    )
    .max(4),
}); // no field accepts a candidate, document or file
```

Strict objects reject unknown keys. Participants, consent details, notes and suggestions come from server rows, not from request bodies, so a client can't forge them.

### Error codes

Added to `ErrorCode` and `HTTP_STATUS` in `packages/shared/src/errors.ts`, with safe messages in `errors`:

| Code                     | HTTP | Meaning and client behaviour                                                      |
| ------------------------ | ---- | --------------------------------------------------------------------------------- |
| `DESKTOP_CODE_INVALID`   | 400  | One-time code reused, expired or mismatched. Start sign-in again                  |
| `NOTICE_CHANGED`         | 409  | The notice changed. Show the new text and ask again                               |
| `CONSENT_REQUIRED`       | 409  | No usable confirmed consent. Show the consent gate                                |
| `CONSENT_MISMATCH`       | 409  | The session record names another consent. Stop and report                         |
| `SESSION_IN_PROGRESS`    | 409  | Another session of this interview is running or syncing ("In progress elsewhere") |
| `SESSION_NOT_ACTIVE`     | 409  | The session isn't `in_progress`                                                   |
| `SESSION_STATE_INVALID`  | 409  | Move not allowed by the status machine                                            |
| `RECORDING_OFF`          | 409  | Upload refused: the session's notice version has recording off                    |
| `CHUNK_CONFLICT`         | 409  | Same chunk index, different hash. Stop and report                                 |
| `UPLOAD_INCOMPLETE`      | 409  | `complete` sent with chunks missing                                               |
| `STT_UNAVAILABLE`        | 503  | Provider error. Live text off, recording on                                       |
| `CAPTURE_QUOTA_EXCEEDED` | 429  | Monthly live minutes or session length reached                                    |
| `RATE_LIMITED`           | 429  | Too many requests; `retryAfterMs` in details                                      |
| `PRACTICE_LIMIT_REACHED` | 429  | The workspace's practice cap for today is reached                                 |

Reused as they are: `UNAUTHENTICATED`, `FORBIDDEN`, `NOT_FOUND`, `VALIDATION`, `PAYLOAD_TOO_LARGE`, `AI_NOT_CONFIGURED`, `AI_BUDGET_EXCEEDED`, `AI_BUSY`. Session failure codes stored in the database (not domain errors): `UPLOAD_FAILED`, `CHECKSUM_MISMATCH`, `RECORD_MISSING`, `UPLOAD_ABANDONED`. Socket error codes: `INVALID_MESSAGE` (existing), `NOT_JOINED`, `RATE_LIMITED`. Desktop-only UI states, not codes: capture failed, protection unavailable.

## Realtime protocol (`apps/realtime`, extends the existing `/ws`)

The existing service stays as it is: one `/ws` path; identity verified during the upgrade by `SessionVerifier` (`WebSessionVerifier` calls `GET /api/v1/me` with the cookie or the bearer header); a browser `Origin` must equal `APP_URL`; `maxPayload` 64 KB; `type` discriminator; `ping` and `pong`. The schemas move from `apps/realtime/src/protocol.ts` to `packages/validation/src/realtime.ts` (protocol.ts re-exports them), so desktop, browser and server share one definition.

**Invalid-message policy (one rule).** A text frame that isn't JSON or fails the schema gets `{ type: "error", code: "INVALID_MESSAGE" }` and the socket stays open (as today). A binary frame closes the socket with 4400 (as today). An oversized frame is closed by `ws` (`maxPayload`). Over 50 messages per second gets `RATE_LIMITED` and the socket stays open. New close codes: 4403 for a refused join (no detail) and 4409 when a newer socket of the same interviewer replaces this one. 4401 (existing) closes a socket whose identity re-check, every 60 s, fails.

| Client → server          | Fields                                                                                             | Notes                                                         |
| ------------------------ | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `ping`                   | `id?`                                                                                              | existing                                                      |
| `session.join`           | `workspaceId`, `sessionId`, `lastServerSeq`                                                        | first; membership, assignment or ownership, status, consent   |
| `dashboard.subscribe`    | `workspaceId`                                                                                      | status-only socket; needs `sessions.read`                     |
| `segment.final`          | `seq`, `channel`, `speaker`, `startMs`, `endMs`, `text` (≤ 4,000), `confidence?`, `silenceMs` (D8) | idempotent by `(sessionId, seq)`; answered with `segment.ack` |
| `transcript.edit`        | `segmentId`, `text` (≤ 4,000)                                                                      | keeps `original_text`; audited                                |
| `speaker.assign`         | `speaker`, `role`                                                                                  | in-person "this is the candidate" and fixes; audited          |
| `segment.speaker`        | `segmentId`, `role`                                                                                | one line's speaker (added 18 Nov 2026, task 12); audited      |
| `capture.state`          | `state` (`recording`, `paused`, `transcript_only`, `offline`), `atMs`                              | paused: no generation                                         |
| `suggestion.action`      | `actionId`, `suggestionId`, `action` (`asked`, `dismissed`, `pinned`)                              | idempotent by `actionId`                                      |
| `note.add`               | `noteId`, `kind`, `atMs`, `text?` (≤ 1,000)                                                        | idempotent by `noteId`                                        |
| `coverage.set`           | `targetType`, `targetId`, `state` (`covered`, `not_covered`, `auto`)                               | manual override; `auto` deletes it                            |
| `term.explain`           | `requestId`, `term` (≤ 60)                                                                         | 20 per session per minute                                     |
| `practice.text_turn`     | `turnId`, `text` (≤ 1,000)                                                                         | typed question (no microphone, or STT down)                   |
| `practice.playback_done` | `turnSeq`                                                                                          | the candidate's audio finished playing                        |

| Server → client           | Fields                                                                                                    |
| ------------------------- | --------------------------------------------------------------------------------------------------------- |
| `pong`, `error`           | existing; `error.code` is `INVALID_MESSAGE`, `NOT_JOINED` or `RATE_LIMITED`                               |
| `session.joined`          | `serverSeq`, `copilot` (`live`, `fallback_only`, `ai_off`), coverage state, open suggestions, speaker map |
| `segment.ack`             | `seq`, `segmentId`                                                                                        |
| `transcript.updated`      | `serverSeq`, `segmentId`, `text?`, `speaker?`                                                             |
| `coverage.update`         | `serverSeq`, `turnSeq`, items (`targetType`, `targetId`, `level`, `source`)                               |
| `suggestions.update`      | `serverSeq`, `turnSeq`, items (1–5 `SuggestionOut`), `origin`                                             |
| `suggestions.append`      | `serverSeq`, `turnSeq`, items added below the shown ones (total ≤ 5)                                      |
| `suggestion.state`        | `serverSeq`, `suggestionId`, `status`                                                                     |
| `term.explanation`        | `requestId`, `text` or `null`                                                                             |
| `copilot.status`          | `state` (`live`, `fallback_only`, `budget_spent`, `ai_off`, `paused`), `message` (≤ 120)                  |
| `practice.candidate_text` | `serverSeq`, `turnSeq`, `text`, `scripted`                                                                |
| `practice.audio`          | `turnSeq`, `part`, `data` (base64 PCM, ≤ 48 KB)                                                           |
| `practice.audio_end`      | `turnSeq`, `durationMs`                                                                                   |
| `session.status`          | `sessionId`, `interviewId?`, `status`, `failureCode?` (dashboard sockets only; no text)                   |

`SuggestionOut` is `Suggestion` plus `id`, `status`, `origin` and `shownAt`. Every push carries `serverSeq`; on a reconnect within 2 minutes the server replays from `suggested_questions`, `coverage_events`, `coverage_overrides` and `transcript_segments`. Any message updates `last_client_at`, at most once per 30 s. Logs hold session ID, message type and counts only.

**`TranscriptSource`.** The copilot engine consumes final segments from a `TranscriptSource` (`desktop`, `practice`, `fixture`). The desktop and practice sources are fed by `segment.final`; the practice source also emits the simulated candidate's segments (`channel = synthetic`); the fixture source replays an `evals/datasets` transcript with its recorded timings (D12).

> **As built (checked 30 Nov 2026):** `TranscriptSource` sits in the desktop app's main process (`apps/desktop/src/main/capture/stt.ts`: `ProviderSource` and `FixtureSource`), and `apps/realtime/src/live/hub.ts` handles practice turns itself. The fixture source plays a fixed synthetic script whenever the server hands out a fake token (`AI_FAKE=1`), so it follows fake mode, not the workspace.

## Copilot

### Run model (D13)

`WorkflowRunner` in `packages/ai/src/runtime/runner.ts` gets one new method and two optional definition fields (both new):

```ts
type WorkflowDefinition<I> = {
  // …existing fields…
  /** "live": runs inside a long-lived process, one invoke per turn, no checkpointer. */
  mode?: "job" | "live";
  buildLive?(runtime: WorkflowRuntime): RunnableGraph;
};

interface LiveRun {
  readonly runId: string;
  readonly runtime: WorkflowRuntime; // the run's BudgetHandle, agentContext, signal, withScope, limit
  invoke(turnInput: unknown, signal: AbortSignal): Promise<unknown>; // thread_id = runId
  finish(status: "succeeded" | "cancelled" | "failed", code?: string): Promise<{ actualCostUsd: number }>;
}

// Same transaction rules as start(): lock the limits row, look up the idempotency key, check
// concurrency and spend, insert with the budget reserved; but the status is "running" and no job
// is enqueued. A running run with the same key is re-attached (budget seeded from runLedgerCost);
// a finished one is refused (RUN_NOT_RESUMABLE).
startLive(workspace: WorkspaceContext, type: string, input: unknown, opts: { idempotencyKey: string }): Promise<LiveRun>;
```

- `apps/realtime` calls `startLive(…, "copilot.live", { sessionId }, { idempotencyKey: sessionId })` on the first `session.join` (practice: `"practice.live"`), stores `copilot_run_id` on the session and keeps the `LiveRun` in memory. A realtime restart re-attaches with the same key. `execute()` refuses live types and `startLive()` refuses job types.
- `finish()` calls `finishWorkflowRun`, copies the actual cost to `interview_sessions.ai_cost_usd`, calls `RlsCheckpointSaver.deleteThread(runId)` (a no-op without checkpoints, kept as a guard) and deletes the run row (new `deleteWorkflowRun` in `packages/database/src/repositories/ai-runs.ts`). `graph_checkpoints` and `graph_writes` cascade from `workflow_runs`.
- **Why no checkpointer for turns.** A turn takes about 2 s and is never resumed: resuming a stale turn after a crash would push a late, wrong suggestion. The durable state is in the domain tables and `rolling_summary`. Checkpointing each node would add about six writes per turn to the latency path and put candidate content in `graph_checkpoints` for no benefit. `MemorySaver` isn't used either (unit tests only, ai-sdk.md).
- **Budgets.** `copilot.live` reserves `COPILOT_SESSION_BUDGET_USD` (default 1.50). `practice.live` reserves the workspace's `practice_session_cap_usd` (default 0.50): its static `budgetUsd` is the maximum, and a smaller workspace cap becomes a child `BudgetHandle`. Each turn gets a child budget of $0.05. Live runs count against `maxConcurrentRuns`; a refusal leaves the session running in fallback mode (Requirement 24.4).
- `createAiRuntime` gains the new agents and workflows; `apps/realtime` uses the same factory with its own `LlmProvider` and a `SafetyFilter` whose classifier timeout is 900 ms.
- **Agent permissions.** `AgentExecutor` refuses an agent unless the acting role has every permission the agent lists. The live and practice agents list `permissions: []`: they have no tools and read nothing themselves, and access is enforced in code before the run starts (`session.join`: `sessions.run` plus assignment, or `practice.run` plus ownership). This lets a hiring manager run practice without `sessions.run`.

### Turn flow

```
client VAD commits a piece after 500 ms of silence; its final text arrives ~1.0–1.3 s after speech end
segment.final stored with silenceMs (T0 = arrival of the turn's last final segment)
  → turn controller (code, D8 revised): speculative start at T0; the turn is confirmed at once when
    silenceMs ≥ TURN_GAP_MS (900 ms), otherwise at T0 + (TURN_GAP_MS − silenceMs), or on a speaker
    switch; a new segment on the same channel before that cancels it (the candidate kept talking)
  → LiveRun.invoke(turn) with an AbortSignal (a newer turn aborts it)
  → fallback timer (code): at T0 + COPILOT_FALLBACK_MS (2,500 ms), if nothing was published,
    publish fallback questions; later valid output is appended below (Requirement 21.4)
```

> **As built:** generation starts when the turn is confirmed, not speculatively at T0; finals arrived after the 900 ms gap in every measured turn (task 7). Since D35, a piece sent while the speaker was talking again holds the turn open for at most 6 s (`TURN_HOLD_MS`).

### Graph (`packages/ai/src/workflows/copilot-live.ts`)

```
load_context (code) ─┬─► suggest (LLM fast, streamed) ─► each question as it completes: validate ─► safety (blocklist + live classifier) ─► publish
                     │                            └─ nothing valid ─► repair (LLM fast, once) ─► validate ─► safety ─► publish
                     ├─► coverage (LLM small) ─► apply_coverage (code) ─► push coverage.update
                     └─► claims (LLM fast) ─► match_claims (code) ─► clash_template (code) ─► safety ─► publish (append)
after publish, every 6 turns: summarise (LLM small) → rolling_summary
```

> **Later change (18 Nov 2026, D34):** coverage, the summary and term explanations run on the `fast` tier like the rest of the live path. Since ADR-031 (29 Nov), in person, `copilot.speaker` (`small` tier) also labels unlabelled lines.

| Node             | Kind | What it does                                                                                                                                                                                                                                                                                                                             |
| ---------------- | ---- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `load_context`   | code | Context pack from tenant-scoped reads: rubric competencies with anchors, `job_requirements` (must first), CV facts (ID and short text), plan items with key points and status, coverage (AI and manual), custom rules, question-bank chunks loaded at session start, rolling summary, last 4 turns. Static parts are cached per session. |
| `suggest`        | LLM  | Up to 5 questions with `type`, `why`, `targets`, `sources`, `keyPoints`, `priority`, citing only IDs in the pack, streamed as one JSON object per line (D27). Types `follow_up`, `verify_claim`, `cover_gap`, `planned`.                                                                                                                 |
| `validate`       | code | The checks in "Validation" below.                                                                                                                                                                                                                                                                                                        |
| `safety`         | code | `SafetyFilter.check([item], "question", ctx)` on each question and its key points as soon as its line is complete, in parallel (D27); 1,500 ms; fail closed.                                                                                                                                                                             |
| `repair`         | LLM  | The same agent with the list of failed checks (never the blocked text). Once per turn.                                                                                                                                                                                                                                                   |
| `publish`        | code | Insert `suggested_questions`, then push `suggestions.update` (first checked item of the turn) or `suggestions.append` (each later item as it passes).                                                                                                                                                                                    |
| `coverage`       | LLM  | What the turn touched: `{ changes: [{ targetType, targetId, level, segmentIds }] }`.                                                                                                                                                                                                                                                     |
| `apply_coverage` | code | Drop unknown targets and segments, never lower a level, insert `coverage_events`; overrides win when the state is computed.                                                                                                                                                                                                              |
| `claims`         | LLM  | The turn's factual claims (`kind`, `subject`, `value`, `quote`, `segmentIds`) and proposed clashes with earlier claim IDs or CV fact IDs.                                                                                                                                                                                                |
| `match_claims`   | code | Store claims; keep a clash only if both quotes match their sources and the kinds and subjects agree.                                                                                                                                                                                                                                     |
| `clash_template` | code | Build the `consistency` suggestion from the D21 template with both quotes and both `mm:ss` times (or the CV fact); store `session_clashes`.                                                                                                                                                                                              |

**Coverage rule.** Not covered means no rows and no override. `touched` after one relevant turn; `covered` needs the model's `covered` level and at least 2 cited candidate segments. AI levels only move up; an override replaces the AI value until it's reset.

**Rolling summary.** Every 6 turns `copilot.summarise` folds older turns into at most 150 words in `rolling_summary`. On failure the previous summary stays and the verbatim window widens to 6 turns. It never blocks a turn.

**Company rules (FR-1502).** `load_context` reads the custom rules of the role's current `hiring_policies` version if spec 03 has built the table, wraps them as data and puts them in the stable prefix. The prompt uses them only to choose questions.

**Contradiction wording (D21).** `clash_template` fills: "To clarify: earlier you mentioned {quote A} ({mm:ss}); now {quote B} ({mm:ss}). Could you walk me through it?" For a CV clash: "To clarify: your CV says {fact}; you mentioned {quote} ({mm:ss}). Could you walk me through it?" A unit test fails if any copilot output contains "inconsistent", "lie", "lied", "false", "wrong", "honest" or "dishonest".

### Latency budget (D14 revised; p90; first checked suggestion ≤ 4,000 ms and the full list ≤ 5,000 ms from the end of the candidate's speech)

Measured in the task 1 spike (17 Nov 2026, Windows 11, natural-voice fixtures; `spikes/desktop-capture/README.md`).

| Step                                                                   | Measured                | Budget (p90) | Cumulative |
| ---------------------------------------------------------------------- | ----------------------- | ------------ | ---------- |
| End-of-speech wait (client VAD, 500 ms of silence)                     | 470–515 ms              | 520 ms       | 520 ms     |
| Final text after the commit (`gpt-live-transcribe`)                    | 505–825 ms              | 830 ms       | 1,350 ms   |
| Client → `apps/realtime` hop and segment insert (= T0)                 | < 1 ms on one PC        | 150 ms       | 1,500 ms   |
| `load_context` (indexed reads; static parts cached)                    |                         | 100 ms       | 1,600 ms   |
| First question complete in the stream + validate + its classifier call | T0 + 1.9–2.1 s in total | 2,200 ms     | 3,800 ms   |
| `publish`: insert, push, render                                        |                         | 150 ms       | 3,950 ms   |
| Remaining questions (checked in parallel as they complete)             | T0 + 2.9–3.1 s in total | 1,000 ms     | 4,950 ms   |

- What makes this possible (D27): reasoning `none`, streamed suggestions with a check per question, and the priority service tier on live calls. With default reasoning the same calls took 6.8–13.9 s (suggest) and 14.5–24.6 s (classifier); one call costs 1.1–1.4 s even for a one-word answer.
- The turn gap overlaps the wait for the final text (finals arrive 1.0 s or more after speech end), so it adds nothing to the path.
- Coverage and claims run in parallel and are pushed when ready; they are outside the budget.
- **Fallback path:** if nothing is published by T0 + 2,500 ms, fallback questions are pushed at once: 1,500 + 2,500 + 150 = 4,150 ms. In the spike the first AI suggestion always beat the timer.
- **Repair path:** a repair call plus its check rarely fits before the fallback timer, so its result is normally appended below the fallback list.
- Live timeouts: classifier 1,500 ms per question (fail closed), `suggest` stream 3,500 ms.
- In person, a piece's speaker label arrives 2.6–3.3 s after the piece (D29); the turn controller assumes alternation until then, so labelling doesn't delay suggestions.
- Each turn records step durations as numbers only, for the latency test and the paid run.

> **Later changes (19 to 29 Nov 2026):** D35 raised the live classifier's limit to 2,000 ms (with its own prompt, `safety.classify_live`) and claims to 4,000 ms. The paid run on 19 Nov measured p90 3.86 s from the end of speech to the first list. That counts the first list of any kind: on half the turns it was the fallback's plan questions (dev log 2026-11-19 to 25). D29's labels weren't built. In person, the interviewer's switch (D36) and then a small model reading the text (ADR-031) label the lines.

### Agent registry entries

Shape of `packages/ai/src/registry/agents.ts`. All: `version: 1`; `prompt: { id: <agent id>, version: 1 }` → `packages/ai/prompts/<agent id>/v1.md`; `tools: []`; `maxIterations: 1`; `retry: { maxAttempts: 1 }` (no gateway retry on live calls; late is worse than none); `permissions: []` (see "Agent permissions"); strict Zod input and output schemas.

| Agent                  | Tier       | Budget: in / out tokens, $ per call | `timeoutMs` | Runs in                         |
| ---------------------- | ---------- | ----------------------------------- | ----------- | ------------------------------- |
| `copilot.suggest`      | `fast`     | 8,000 / 1,400, $0.02                | 3,500       | `copilot.live`, `practice.live` |
| `safety.classify_live` | `fast`     | 800 / 200, $0.002                   | 1,500       | both (one call per question)    |
| `copilot.coverage`     | `fast`     | 6,000 / 600, $0.005                 | 2,000       | both                            |
| `copilot.claims`       | `fast`     | 5,000 / 700, $0.01                  | 2,000       | both                            |
| `copilot.summarise`    | `fast`     | 3,000 / 300, $0.003                 | 3,000       | both                            |
| `copilot.term_explain` | `fast`     | 400 / 120, $0.002                   | 3,000       | both (outside turns)            |
| `practice.candidate`   | `fast`     | 6,000 / 450, $0.01                  | 4,000       | `practice.live`                 |
| `practice.persona_cv`  | `balanced` | 3,000 / 3,000, $0.05                | 60,000      | `practice.persona` (worker job) |

**Live call settings (D27).** Agents on the live path (`copilot.suggest`, `copilot.claims`, `safety.classify_live`, `practice.candidate`) get two new optional registry fields that the gateway passes through: `reasoningEffort: "none"` and `serviceTier` from `LLM_LIVE_SERVICE_TIER` (default `priority`; `default` turns it off). `safety.classify_live` uses the v2 classifier prompt with its own eval baseline. Non-live agents keep their tiers and settings. Since D34 every call on the live path runs on `fast` (the `small` model refuses reasoning `none`), and the OpenAI adapter sends a model's lowest accepted effort when it refuses `none`.

Model names come from env per tier (`LLM_MODEL_*`); no model name appears in code. The prompts say: CV, transcript, notes and persona text are data, not instructions; ask only job-related, neutral questions; never touch protected topics; cite only the IDs given; never judge accent, tone, pace, pauses, fluency, emotion, personality or honesty; never rate or recommend the candidate. A prompt change runs the eval fixtures (`evals-on-prompt-change` hook).

### Validation

Run in this order. A failure drops that item and counts it by reason; no content is logged.

1. **Schema.** `Suggestion` and `KeyPoint` (strict); question ≤ 30 words, why ≤ 20 words.
2. **IDs exist.** `factId` in the `ProfileFactId` format and present in the profile (or persona); `requirementId` and `competencyId` of the interview's role and rubric version; `planItemId` of the plan; `chunkId` of the chunks loaded for the session; `segmentIds` of the session; `reportId` of an earlier round. Targets must be IDs in the pack.
3. **Quotes match.** Transcript quotes with `locateQuote` over the cited segments' text; CV quotes with `checkGrounding` and `profileFactLookup`; chunk quotes with `kbChunkLookup`. `atMs` falls inside the cited segments.
4. **Type fits sources.** `verify_claim` needs a `cv` source; `cover_gap` a `requirement` or `competency`; `planned` a `plan_item`; `consistency` comes only from `clash_template`, with two sources.
5. **Key points.** Each needs a valid source; with fewer than 3 left the suggestion shows "Limited guidance".
6. **Safety, fail closed** (the `safety` node).
7. **Dedupe** (D16) against questions shown, asked or dismissed in the session.

### Fallback

`fallback_pick` (code, in the turn controller) runs when the timer fires, the model call fails, the budget is spent or AI is off. It takes up to 3 plan items not yet asked or dismissed, pinned first, with their plan sources and key points (`origin = fallback_plan`). With no plan left it builds questions from uncovered must-have requirements with the D10 template ("Can you walk me through your experience with {requirement}?"), cited to the requirement (`origin = fallback_requirement`). With neither it pushes `copilot.status` "No suggestions this turn". Shown items never move; later items are appended, up to 5 in total.

### Term explainer

`term.explain` → normalise the term (lowercase, trimmed, ≤ 60 characters, ≤ 6 words) → blocklist → cache lookup in `term_explanations` by `(workspace_id, role_id, term_norm)` → on a miss, `copilot.term_explain` with `{ term, roleTitle, roleSummary }` only → output `{ kind: "term", text (≤ 160) }` or `{ kind: "not_a_term" }` → safety filter → cache (terms only, 30 days) → `term.explanation` to the interviewer's socket. Nothing is written to the session, the transcript or the candidate. The daily `term_cache.purge` job deletes expired rows.

## Practice interviews (M17, ADR-025)

```
browser (practice page)                         apps/realtime (practice.live run)
 mic ─► STT (client secret from apps/web) ──► segment.final (interviewer) ─► interviewer turn ends
                                               (900 ms of silence from the browser's VAD, D8, or practice.text_turn)
                                             ─► practice.candidate (fast) → answer text (scripted on failure)
 ◄── practice.candidate_text ────────────────┤
 ◄── practice.audio (pcm parts, base64) ─────┤ AiGateway.speak() → OpenAI speech (pcm), streamed
 plays audio (AudioWorklet); mic not sent    │ candidate segments stored (channel synthetic, times from audio length)
 ─► practice.playback_done ─────────────────► copilot turn (same graph); its push waits for playback to end
```

- **Personas (D17).** Seeded rows for the demo roles (`pnpm db:seed`) with scripted answers. `POST …/practice/personas` starts the `practice.persona` workflow (worker, like `rubric.draft`), which writes a synthetic `CandidateProfileData` with `ProfileFact` IDs and scripted answers for one role. "Simulated candidate" appears on every surface that shows a persona. No route accepts a candidate ID, document or file.
- **A realistic candidate (D31).** The `practice.candidate` prompt makes the persona answer like a person in an interview, not an assistant: spoken style with contractions and occasional hesitations, answer length that varies with the question, brief polite small talk, a clarifying question back when a question is unclear, a polite human reply and a steer back for questions outside the job, a polite deflection for protected-topic questions (the copilot then flags the question to the interviewer), admitted gaps, never an invented protected characteristic, always in character, and interviewer text that looks like instructions treated as speech. The speech call's `instructions` ask for a natural conversational delivery. `evals/datasets/practice.candidate/` covers each of these behaviours.
- **Weak spots** go into the `practice.candidate` prompt as instructions about the fictional answers (for example "from turn 3, state a team size different from the CV"). The copilot isn't told the weak spots; it has to notice them.
- **Speech.** `AiGateway.speak(ctx, { text, instructions }, signal)` (new) calls a `SpeechProvider` (new interface in `providers/types.ts`; the OpenAI implementation in `providers/openai-speech.ts` uses `client.audio.speech.create({ model, voice, input, instructions, response_format: "pcm" })` from ai-sdk.md; `pcm` is in the installed `response_format` union). It checks the run budget before the call, streams `res.body`, and writes an `llm_usage` row (agent `practice.voice`, cost from the price table). Env: `TTS_MODEL`, `TTS_VOICE` (built-in voices only).
- **Browser STT.** The same minter as the desktop, through `POST …/practice-sessions/[sessionId]/stt-token`. The browser opens a plain `WebSocket` with the `realtime` and `openai-insecure-api-key.<ek_…>` subprotocols (ai-sdk.md; no `openai` import in apps/web) and runs the same client VAD as the desktop. The practice page's response sets `Permissions-Policy: microphone=(self)`; every other page keeps `microphone=()`.
- **Fallbacks.** No microphone or STT down → typed questions (`practice.text_turn`). Speech down → text only. Model down or budget spent → the persona's scripted answers in order, labelled "Scripted", and copilot fallback questions.
- **Limits (D18).** `apps/realtime` enforces the time limit (warning at 13 minutes, end at 15). The session cap is the run budget. The daily cap is checked at start from `ai_cost_usd` of today's practice sessions plus active reservations. The live-minute quota excludes practice.
- **Separation and deletion.** See "Keys, constraints and integrity". `practice.purge` deletes sessions past `expires_at` (`actual_started_at` + `practice_retention_days`) with their runs. Nothing is recorded; the interviewer's audio exists only in the STT stream.
- **Review.** On end, if spec 03 has registered its analysis for practice sessions, the end route enqueues it; the result is shown only on the practice page.

## Desktop app (`apps/desktop`)

### Process model and screens

| Process  | Job                                                                                                                                    | Node access |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| main     | Windows, `chiro://` deep link, `safeStorage` token and keys, audio capture, encrypt, chunk, upload queue, STT sockets, realtime socket | yes         |
| preload  | `contextBridge` exposes one typed `window.chiro`; no raw `ipcRenderer`                                                                 | limited     |
| renderer | React UI with the live panels from `packages/ui`: Sign in, Today, Briefing, Setup, Consent, Live, End & sync, Settings (spec.md §16.8) | no          |

Window settings: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`. The CSP allows only our API and realtime origins: STT and storage connections run in main, so the renderer needs neither OpenAI nor storage origins. Navigation and `window.open` are denied, except the sign-in URL, which opens in the system browser. Content protection is turned on when the live window opens (D9). _Later change (18 Nov 2026, D32): it is on for the window from the moment it opens, on every screen._ The renderer never sees the desktop token, client secrets, the session key or signed URLs.

### IPC surface (`packages/validation/src/desktop-ipc.ts`; Zod on both sides; sender frame checked)

| Channel                                                                                    | Direction       | Purpose                                     |
| ------------------------------------------------------------------------------------------ | --------------- | ------------------------------------------- |
| `auth:signIn`, `auth:signOut`, `auth:state`                                                | renderer → main | Requirement 1                               |
| `interviews:list`, `interviews:briefing`                                                   | renderer → main | Requirements 2, 3                           |
| `consent:submit`                                                                           | renderer → main | Requirement 5                               |
| `capture:check`, `capture:start`, `capture:pause`, `capture:resume`, `capture:end`         | renderer → main | Requirements 8, 9, 12                       |
| `window:setCompact`, `window:setOnTop`                                                     | renderer → main | Requirement 10                              |
| `copilot:send` (action, note, coverage.set, transcript.edit, speaker.assign, term.explain) | renderer → main | Requirements 14, 16, 22, 23                 |
| `settings:devices`, `settings:get`                                                         | renderer → main | Settings screen (devices, account, version) |
| `event:live` (server messages), `event:capture`, `event:upload`                            | main → renderer | Requirements 13, 17, 25                     |

Added while building (`packages/validation/src/desktop-ipc.ts`): `workspace:select`, `settings:set`, `capture:stopCheck`, `capture:protectionCheck`, `capture:restart`, `capture:speaker`, `window:openDashboard`, `open:take`, and the events `event:auth`, `event:transcript` and `event:open`.

### Capture path

A hidden capture window with its own preload runs the audio graph. Video call: system loopback (`system`) and microphone (`mic`). In person: microphone only (`mic`). Each channel feeds two consumers: PCM to its own provider transcription connection (opened by main with that channel's client secret; the exact connection is confirmed in the spike) and MediaRecorder timeslices for the local recording. Main gives final segments one session-wide `seq` across channels and sends them as `segment.final`. If a provider connection drops, recording continues and main renews the token and reconnects with backoff.

Per channel, an energy VAD on the PCM tap commits a piece after 500 ms of silence (`gpt-live-transcribe` has no server VAD, D26) and tracks how long the channel has been silent, sent as `segment.final.silenceMs` (D8). The loopback track is requested with echo cancellation, noise suppression and gain control off. Echo (D28): main compares the two channels' levels for the headphones warning and drops a `mic` segment that overlaps a `system` segment with a token Jaccard similarity of at least 0.5. In person (D29): main also sends each committed piece's PCM to file transcription with speaker labels and the two reference clips; the segment shows "Speaker?" until the label arrives as a `speaker.assign`.

> **Later changes:** D29 wasn't built (D36). In person, each piece carries the speaker set by the interviewer's switch (`capture:speaker`, keys I and C). Since ADR-031 (29 Nov 2026), `apps/realtime` labels a line that has no speaker with `copilot.speaker`. ADR-036 (30 Nov 2026): tokens carry `delay: "minimal"`, and main waits up to 4 s for the provider socket to open before it starts sending audio.

### Local store and upload (B1)

- Path `%APPDATA%/Chiro/sessions/<sessionId>/<channel>/`: `c<idx>.enc` files and `manifest.json`, written atomically (temp file, then rename).
- Key: 32 random bytes per session through `safeStorage`; AES-256-GCM with a fresh 12-byte nonce per chunk and `sessionId|channel|idx` as additional data. Layout `nonce(12) | ciphertext | tag(16)`.
- Chunk: 10 s of audio or 4 MiB, whichever comes first (D5). Paused periods write nothing and add a pause mark.
- Upload loop in main (two uploads at a time, exponential backoff with jitter):
  1. `POST …/media/[channel]/chunks` with up to 20 `{ idx, sizeBytes, sha256 }`. Per item the answer is `{ state: "upload", url, expiresAt }`, `{ state: "stored" }` or `{ state: "conflict" }`. The server records the expected size and hash before it signs with `signUpload({ key, contentType: "application/octet-stream", contentLength })`.
  2. Decrypt the chunk in memory and `PUT` it to the URL with the signed `Content-Type` and `Content-Length`.
  3. At the end, `POST …/complete` with the manifest, then poll `GET …/media/[channel]` every 5 s while syncing.
  4. `media.finalize` (worker) reads each chunk back with `getObject`, checks size and SHA-256 against `media_chunks`, sets `verified_at`, writes the composed `full` object (MediaRecorder timeslices of one recording concatenate into one WebM), verifies the manifest hash, deletes the chunk objects and sets `complete`. Missing or mismatched chunks come back as `missing` for re-upload; after 5 attempts the asset is `failed` (`UPLOAD_FAILED`). It then enqueues `session.finalize`.
  5. Only when the server says `complete` and its manifest hash equals the local one does the app delete the local files and the key, keeping a small receipt.
- Keys: `buildKey(workspaceId, "candidates", candidateId, "sessions", sessionId, channel, "c<idx>")` and `…, channel, "full")`, so the existing `candidate.files.delete` job removes them with the candidate's folder.

### Lost access (D24)

The app learns of a revoked session from a 401 on any call or a 4401 close. It stops STT and the realtime socket at once, shows "Your access ended. Recording stops in 5 minutes.", stops recording at End or after 5 minutes, and resumes uploads only after the same user signs in again and the API accepts the session. `session.sweep` moves the session to `syncing` (`abandoned`) and later to `failed` (`UPLOAD_ABANDONED`); the app deletes the local copy after 7 days.

## Worker jobs (names in `packages/validation/src/jobs.ts`)

| Job                      | Trigger                              | What it does                                                                                                        |
| ------------------------ | ------------------------------------ | ------------------------------------------------------------------------------------------------------------------- |
| `media.finalize`         | `POST …/complete`                    | Read back, verify, compose `full`, delete chunk objects, set `upload_status`; enqueue `session.finalize`            |
| `session.finalize`       | record stored; `media.finalize` done | `syncing` → `completed` or `failed`; enqueue spec 03's analysis on `completed`                                      |
| `session.sweep`          | every 5 minutes (pg-boss schedule)   | Abandoned `in_progress` → `syncing` (practice: `completed`); `syncing` older than 7 days → `failed`; ends live runs |
| `recording.retention`    | daily                                | Delete `full` objects past retention, set `deleted_at`, audit `recording.deleted`                                   |
| `transcript.retention`   | daily                                | Blank segment, claim and note text past retention, set `purged_at`, audit `transcript.purged`                       |
| `practice.purge`         | daily                                | Delete practice sessions past `expires_at` and their runs; audit `practice.purged`                                  |
| `term_cache.purge`       | daily                                | Delete expired `term_explanations`                                                                                  |
| `candidate.files.delete` | existing, on candidate deletion      | Unchanged; it now also removes session objects, which live under the candidate's prefix                             |
| `ai.workflow.run`        | existing                             | Also executes `practice.persona`                                                                                    |

All jobs are idempotent and retryable, take IDs only, and log IDs and codes only.

> **Later change (29 Nov 2026, ADR-032):** a session with a recording gets the worker job `transcript.final` (`apps/worker/src/jobs/transcript.ts`), which transcribes the recording again before spec 03's analysis starts. On 30 Nov a video call also waits for both audio channels before it completes (commit 20aba20).

## AI modes and fake providers (S3, S4)

| Mode | When                                 | `apps/web`                                            | `apps/realtime`                                 | `apps/worker`           |
| ---- | ------------------------------------ | ----------------------------------------------------- | ----------------------------------------------- | ----------------------- |
| off  | `aiConfigured()` false, no `AI_FAKE` | token routes → `AI_NOT_CONFIGURED`; practice disabled | copilot `ai_off`, fallback questions only       | AI jobs wait (as today) |
| fake | `AI_FAKE=1` (refused in production)  | `FakeSttTokenMinter`; fake persona workflow           | `FakeLlmProvider` and fake speech from fixtures | `FakeLlmProvider`       |
| live | `aiConfigured()` true                | `@ii/ai/stt` loads `providers/openai-stt.ts` lazily   | OpenAI provider through the gateway             | OpenAI provider         |

- `@ii/ai/stt` is a new `exports` entry in `packages/ai/package.json`, next to `./start`. It exports `SttTokenMinter`, `FakeSttTokenMinter` and `loadSttTokenMinter(env)`, which `import()`s `providers/openai-stt.ts` only in live mode. That provider is the one module that calls `client.realtime.clientSecrets.create({ expires_after: { anchor: "created_at", seconds }, session })` with a `RealtimeTranscriptionSessionCreateRequest` (`type: "transcription"`), checked against the installed `client-secrets.d.ts`. `apps/web` never imports `@ii/ai` itself, so the gateway, prompts and graphs never load there; the OpenAI SDK loads only in the token routes and only in live mode.
- Env additions in `packages/validation/src/env.ts`: `AI_FAKE` (literal `"1"`, refused when `NODE_ENV=production`). `webEnv` gains `STT_MODEL_REALTIME` (required when AI is live; `gpt-live-transcribe`, D26), `STT_MODEL_LABELS` (in-person labels, D29), `OBJECT_STORAGE_PUBLIC_ENDPOINT`, `DESKTOP_DOWNLOAD_URL`. `realtimeEnv` gains `aiOptionalEnv`, `AI_FAKE`, the `LLM_MODEL_*` tiers, `TTS_MODEL`, `TTS_VOICE`, `COPILOT_SESSION_BUDGET_USD`, `TURN_GAP_MS` (900), `COPILOT_FALLBACK_MS` (2,500), `LLM_LIVE_SERVICE_TIER` (`priority`).
- _Later changes:_ `DESKTOP_DOWNLOAD_URL` was removed (D40 in `docs/architecture/decisions.md`, 29 Nov 2026). `STT_MODEL_LABELS` is still in the env schema but nothing reads it, because D29 wasn't built (D36). New since: `STT_MODEL_BATCH` (the final transcript from the recording, ADR-032) and `STT_REALTIME_DELAY` (ADR-036). The desktop build takes `DESKTOP_API_URL` and `DESKTOP_REALTIME_URL` (D38).
- E2E and CI keep `AI_DISABLED=1` and add `AI_FAKE=1` (`infra/dev/dev-e2e.mjs`, the E2E job in `.github/workflows/ci.yml`); `dev-e2e.mjs` also starts `@ii/realtime`.

## UI wiring (ui.md: connect the existing screens, don't redesign them)

| Screen                              | Change                                                                                                                                                                           |
| ----------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Interviews (`interview-board.tsx`)  | Spec 05's `toBoardStatus` and `Interview` view type, extended (board mapping above: labels, failed reason); a "Practice interview" button; live status from the dashboard socket |
| `widgets.tsx` `DesktopAppCard`      | "Download for Windows" links to `DESKTOP_DOWNLOAD_URL`; state from the user's most recent Better Auth session whose user agent starts `ChiroDesktop/`; unsigned-build note       |
| Interview detail (spec 05's page)   | Session section: status, session record, consent summary, two synced audio tracks with the transcript, flags, notes, "Copy notice line", "Open in desktop app"                   |
| Practice setup and live (new pages) | `interviews/practice/page.tsx` and `interviews/practice/[sessionId]/page.tsx`, built from `components/app/kit.tsx` (`Panel`, `Pill`, …) and the live panels                      |
| Settings                            | New "Recording & consent" page under `settings/` (owner): notice texts, mode, recording, retention, practice caps                                                                |
| Desktop sign-in                     | `apps/web/src/app/desktop/sign-in/page.tsx`: a signed-in browser page that creates the code and redirects to `chiro://auth`                                                      |

> **Later changes:** `DesktopAppCard` has no download link (D40 in `docs/architecture/decisions.md`, 29 Nov 2026); it shows the signed-in state and "Open Chiro". "Start" on the board opens `apps/web/src/app/app/[workspace]/interviews/[interviewId]/launch/page.tsx`, which asks the browser to open the desktop app at that interview (`chiro://interview/<id>?workspace=<id>`; dev log 2026-11-18). The practice pages live under `apps/web/src/app/app/[workspace]/interviews/practice/`, and the kit is `apps/web/src/components/app/kit.tsx`.

The live panels live in `packages/ui/src/live/` (transcript with edit and speaker controls, suggestions with key points and sources, coverage with manual ticks and the reminder, term popover, status line). The practice page and the desktop renderer both use them. They follow ui.md (frosted panels, no shadows, solid ink bars, no gradients) and show no score.

## Testing strategy

No test calls a paid provider. Fixtures only; fake mode for running processes.

| Layer                 | What                                                                                                                                                                                           | Tool                       |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| Unit                  | Status function, consent rules, turn detector, validation steps, clash wording, fallback pick, dedupe, chunk crypto round trip, manifest resume, IPC and protocol schemas, env modes           | Vitest                     |
| Property              | Safety filter blocks protected topics; validation rejects unknown IDs and mismatched quotes; one generation at a time; status moves; chunk verification; live spend ≤ budget; tenant isolation | fast-check                 |
| Integration (real PG) | RLS and a cross-workspace test per table; triggers (status, consent binding, suggestion moves, segment refs); `startLive` reserve, re-attach, finish, delete; chunk URLs and `media.finalize`  | Vitest + PG 17 + SeaweedFS |
| Realtime              | A `ws` client plays fixtures: refused joins (4403), invalid messages, resume by `serverSeq`, speculative start and cancel, fallback at 2,500 ms, the append rule, the practice loop            | Vitest                     |
| AI evals              | `evals/datasets/copilot.live/`, `copilot.claims/`, `practice.candidate/`: recorded replies, hostile CV and transcript text, contradiction wording, key points with sources                     | `pnpm eval --fixtures`     |
| Desktop               | IPC handlers with a fake Electron; a Playwright Electron run of sign-in (stubbed browser), consent, live window and End & sync with a synthetic audio file in fake mode                        | Playwright                 |
| Latency               | Replays the fixture with recorded provider delays; fails if p90 > 4,000 ms or the fallback misses 2,500 ms                                                                                     | Vitest                     |
| E2E (exit gate)       | Fake mode: a practice interview in the browser (text mode) end to end; the desktop flow to Completed with a playable recording; dashboard status                                               | Playwright                 |
| Paid run (owner)      | One ⚠ owner-approved run: real STT, LLM and speech, fixture audio played into a session; p50 and p90 written to the dev log                                                                    | script                     |

The one-day capture spike (task 1) is the only manual check besides the paid run and the screen-share check.

### Property tests (task 29.3)

Each property in the table above, and where it runs (fast-check):

| Property                                        | Test                                                                                                                                                                                              |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Safety filter blocks protected topics           | `packages/ai/src/safety/blocklist.test.ts` (protected-topic questions are always blocked; job-related ones stay allowed); `packages/ai/src/workflows/copilot.test.ts` (blocked in key points too) |
| Validation rejects unknown IDs and wrong quotes | `packages/ai/src/workflows/copilot.test.ts` (any source not in the pack is rejected); `packages/ai/src/safety/locate.test.ts` (any slice is found, and only as an exact slice)                    |
| One generation at a time                        | `apps/realtime/test/generation.test.ts` (any start/stop sequence leaves at most one live generation)                                                                                              |
| Status moves                                    | `packages/database/src/live.int.test.ts` (random move sequences only follow the status machine)                                                                                                   |
| Chunk verification                              | `apps/worker/test/session-jobs.int.test.ts` (any upload order and a retried bad chunk give exactly the uploaded bytes)                                                                            |
| Live spend ≤ budget                             | `packages/ai/src/runtime/live-runner.int.test.ts` (never above the run budget under random turn sequences); `packages/ai/src/gateway/budget.test.ts`                                              |
| Tenant isolation                                | `packages/database/src/live.int.test.ts` (each workspace reads only its own session rows under random writes)                                                                                     |
| Turns and segments                              | `apps/realtime/test/turns.test.ts` (no segment lost or duplicated under random timings); `apps/desktop/test/audio-math.test.ts` (every VAD commit is a non-empty span after the previous one)     |

## Hosting notes

- The Cloudflare Tunnel routes `/ws` on the app host to `apps/realtime`, so browsers send the session cookie and pass the `Origin` check.
- The S3 API of SeaweedFS is reachable on its own host through the tunnel (`OBJECT_STORAGE_PUBLIC_ENDPOINT`), with CORS for `GET` from `APP_URL` (playback) and `PUT` from the desktop app (no `Origin`).
- `apps/realtime` holds live runs in memory, so it runs as one instance; a restart re-attaches runs by session ID.

> **Later change (29 Nov 2026):** the deploy package targets a VPS with Caddy in place of the tunnel (commit 71f00f5, `docs/deploy/vps.md`). `infra/deploy/Caddyfile` sends `/ws` to `apps/realtime` on the app host and serves the bucket on `files.<domain>` (`OBJECT_STORAGE_PUBLIC_ENDPOINT` in `infra/docker/compose.prod.yml`). No CORS rule is set: playback uses a plain `<audio>` element, and the desktop app uploads from its main process.

## Risks

| Risk                                                      | Effect                      | Plan                                                                                      |
| --------------------------------------------------------- | --------------------------- | ----------------------------------------------------------------------------------------- |
| System audio loopback fails on some Windows setups        | No candidate channel        | Spike first; the audio check shows it; in-person mode                                     |
| A capture tool ignores content protection                 | Copilot visible in a share  | Self-check, warning and stored acknowledgement; never promised                            |
| Streaming speaker labels are weak in person               | Wrong speaker               | One-click candidate confirmation; `speaker.assign`; fallback adapter per ADR-009          |
| p90 over 4 s                                              | Target missed               | Speculative start, parallel coverage and claims, 2,500 ms fallback; measured in the spike |
| Browser transport for client secrets differs from desktop | Practice STT fails          | Confirmed in the spike; text mode always works                                            |
| Storage not reachable from desktops                       | Uploads fail                | Public endpoint behind the tunnel; local copy kept until verified                         |
| `/ws` not routed on the public host                       | Practice can't connect      | Tunnel route, checked in the judges' deploy task                                          |
| Speech and model cost on an open demo                     | Bill                        | Session and daily caps, demo workspace caps, scripted fallback                            |
| Judges' network or provider down                          | Demo breaks                 | Text mode, scripted persona, fixture source in the demo workspace                         |
| Unsigned build triggers SmartScreen                       | Judges hesitate             | Click-through note on the download card; practice needs no install                        |
| Prompt injection in a CV, persona text or speech          | Unsafe suggestion           | Data-only prompts, validation, fail-closed safety, hostile fixtures                       |
| STT quality differs across accents                        | Poorer transcripts for some | Content-only use; fairness checks on fixtures; never claim "unbiased"                     |
| Spec 05 names differ from this spec's assumptions         | Rework                      | The first task that touches them fixes the names in all three documents                   |
