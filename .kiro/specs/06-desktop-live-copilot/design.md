# Design: Desktop App & Live Copilot (Phase 3)

## Overview

Six runtime parts. Audio goes from the desktop straight to OpenAI (ADR-009). Only text, files and status reach our servers.

```
                      +------------------------------------------------+
                      |  apps/desktop  (Electron, Windows)             |
                      |  main: capture, encrypt, chunk, upload queue   |
                      |  renderer: briefing, live window               |
                      +--+---------+-----------+------------+----------+
                         |         |           |            |
          REST (HTTPS)   |         | audio     | final text | PUT chunk
          sign-in, list, |         | WSS       | + actions  | (signed URL)
          briefing,      |         | (token)   | WSS        |
          /stt-token,    |         v           v            v
          consent,       |   +-----------+  +-----------+  +----------------+
          session record |   |  OpenAI   |  |   apps/   |  | SeaweedFS (S3) |
                         |   | realtime  |  | realtime  |  | private bucket |
                         |   |   STT     |  | turns,    |  +--------+-------+
                         |   +-----------+  | copilot   |           ^
                         v                  +-----+-----+           | signed GET
                  +-------------+                 |                 |
                  |  apps/web   |<--- status -----+ (no text)       |
                  | UI + /api/v1|-----------------------------------+
                  +------+------+      LLM calls: AI gateway (spec 02) -> OpenAI
                         |
                         v
        +--------------------------------+      +---------------------------+
        | PostgreSQL 17 + RLS            |<-----|  apps/worker (pg-boss)    |
        | sessions, segments, media rows |      |  finalise upload, retention|
        +--------------------------------+      |  purge, stuck-session sweep|
                                                +---------------------------+
```

Status flow to the dashboard: the desktop sends `start`, `end` and the session record to `apps/web`; `apps/realtime` and the worker report transitions to the server code that owns the status machine; the dashboard receives status changes (no transcript text) over the same realtime channel and refetches the session.

| Part            | Job in this phase                                                                                                                                                        |
| --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `apps/desktop`  | Sign-in, interview list, briefing, audio check, consent gate, capture, local encrypted recording, resumable upload, live window, session record. No business rules.      |
| `apps/realtime` | Authenticate the socket, check tenant and consent, store final segments, detect turns, run the copilot graph, validate and push suggestions and coverage, store actions. |
| `apps/web`      | REST API (`withApi`), `/stt-token`, upload endpoints, session record, status machine, playback URLs, dashboard screens (connect the existing screens, per `ui.md`).      |
| `apps/worker`   | Finalise uploads (whole-file checksum), retention deletion, storage purge after cascade delete, stuck-session sweeper.                                                   |
| `packages/*`    | `database` (schema, repositories, RLS), `validation` (HTTP and WS Zod schemas shared with the desktop), `storage`, `ai` (copilot graph, agent entry, safety), `shared`.  |
| OpenAI          | Realtime transcription (desktop direct, token minted by the API). LLM calls only through the AI gateway.                                                                 |

**Trust boundaries.** The desktop is untrusted. Every REST call and WebSocket message is authenticated, authorised (membership, role, assignment, consent), validated with Zod and scoped to one workspace before any write. Transcript, CV and notes are data, never instructions.

## Data model

Conventions as in Phase 0 and 1: `id uuid pk default gen_random_uuid()`, `workspace_id uuid not null → workspaces on delete cascade`, `created_at` (and `updated_at` where rows change), UTC timestamps, `unique (workspace_id, id)` as the target of composite FKs, RLS policy `workspace_id = app.current_workspace_id()` with `ENABLE` and `FORCE ROW LEVEL SECURITY` and a `WITH CHECK` on writes, minimal grants for `app_user`. Enums are `pgEnum` in `packages/database/src/schema.ts`. Spec 05 owns `interviews`, `interview_participants` and `interview_plans`; this spec references them by `(workspace_id, interview_id)`.

```
workspace_capture_settings   unique (workspace_id)
                             recording_enabled bool default true
                             recording_retention_days int? default 90            -- null = keep
                             transcript_retention_days int?
                             consent_mode enum(notice_only|explicit_agreement) default explicit_agreement
                             notice_text text, read_aloud_script text, notice_version int default 1
                             grants: SELECT, INSERT, UPDATE; edits bump notice_version and write notice_versions

notice_versions              (workspace_id) → workspaces, version int, notice_text, read_aloud_script, consent_mode,
                             created_by → users;  unique (workspace_id, version);  grants: SELECT, INSERT

interview_consents           (workspace_id, interview_id) → interviews
                             confirmed_by → users, confirmed_at timestamptz (server time)
                             notice_version int, consent_mode enum, recording_enabled bool
                             session_id uuid? (set once, when the session starts)
                             grants: SELECT, INSERT, UPDATE (session_id) only while session_id is null (trigger)

interview_sessions           (workspace_id, interview_id) → interviews
                             (workspace_id, consent_id) → interview_consents
                             started_by → users (the assigned interviewer)
                             capture_mode enum(video_call|in_person)
                             status enum(in_progress|syncing|completed|failed) default in_progress
                             failure_code text?                                   -- safe code, e.g. UPLOAD_FAILED
                             scheduled_start timestamptz?, actual_started_at timestamptz not null,
                             ended_at timestamptz?, duration_ms int?
                             recording_enabled bool not null                      -- copy of the consent record
                             app_version text, device_info jsonb (os, arch only), audio_quality jsonb (counts, codes)
                             questions_asked int?, final_coverage jsonb?, record_synced_at timestamptz?
                             unique (workspace_id, interview_id) where status = 'in_progress'
                             index (workspace_id, interview_id, actual_started_at desc)
                             grants: SELECT, INSERT, UPDATE (status, ended_at, duration_ms, failure_code, audio_quality,
                                     questions_asked, final_coverage, record_synced_at)

session_events               (workspace_id, session_id) → interview_sessions
                             seq int, at_ms int (offset from start),
                             type enum(started|paused|resumed|disconnected|reconnected|quality_warning|
                                       capture_stopped|capture_restarted|ended)
                             code text?                                           -- safe code only
                             unique (session_id, seq);  grants: SELECT, INSERT (append-only)

transcript_segments          (workspace_id, session_id) → interview_sessions
                             seq int, start_ms int, end_ms int
                             speaker text, speaker_role enum(interviewer|candidate|other)
                             text text, confidence real?
                             original_text text?, edited_by → users?, edited_at timestamptz?
                             purged_at timestamptz?                               -- set by transcript retention
                             unique (session_id, seq)                             -- idempotent insert
                             index (session_id, start_ms);  GIN on to_tsvector('simple', text)
                             grants: SELECT, INSERT, UPDATE (text, speaker, speaker_role, original_text, edited_by,
                                     edited_at, purged_at)

coverage_events              (workspace_id, session_id) → interview_sessions
                             turn_seq int
                             target_type enum(competency|requirement|claim), target_id text
                             level enum(touched|covered)
                             segment_ids uuid[]                                   -- all in this session (trigger)
                             grants: SELECT, INSERT (append-only); current state = latest row per
                             (session_id, target_type, target_id)

suggested_questions          (workspace_id, session_id) → interview_sessions
                             turn_seq int
                             type enum(follow_up|verify_claim|cover_gap|consistency|planned)
                             question text (≤ 30 words), why text (≤ 20 words)
                             targets jsonb (ids), sources jsonb (SourceRef[], ≥ 1), priority smallint check in (1,2,3)
                             origin enum(model|fallback_plan), plan_item_id uuid?
                             status enum(shown|asked|dismissed|pinned) default shown
                             shown_at timestamptz not null, acted_at timestamptz?, acted_by → users?
                             index (session_id, turn_seq);  index (session_id, status)
                             grants: SELECT, INSERT, UPDATE (status, acted_at, acted_by);
                             a trigger allows only shown→asked|dismissed|pinned and pinned→asked|dismissed

session_notes                (workspace_id, session_id) → interview_sessions       -- quick notes and flags
                             kind enum(note|flag), at_ms int, text text? (≤ 1000; null for a bare flag)
                             author_id → users
                             check (kind = 'flag' or text is not null)
                             index (session_id, at_ms)
                             grants: SELECT, INSERT, UPDATE (text), DELETE (author only, in the service)

media_assets                 (workspace_id, session_id) → interview_sessions
                             channel enum(mic|system|mixed), mime text
                             storage_key text                                     -- never returned to any client
                             chunk_count int?, size_bytes bigint?, duration_ms int?
                             sha256 text                                          -- whole file, from the manifest
                             upload_status enum(uploading|complete|failed) default uploading, failure_code text?
                             deleted_at timestamptz?, delete_reason text?
                             unique (session_id, channel)
                             grants: SELECT, INSERT, UPDATE (chunk_count, size_bytes, duration_ms, upload_status,
                                     failure_code, deleted_at, delete_reason)

media_chunks                 (workspace_id, media_asset_id) → media_assets
                             idx int, size_bytes int, sha256 text, stored_at timestamptz?
                             pk (media_asset_id, idx)                             -- re-sending a chunk upserts one row
                             grants: SELECT, INSERT, UPDATE (stored_at)

desktop_sessions             (not tenant-owned) user_id → users, token_hash, device_label?, created_at,
                             last_used_at, revoked_at?;  reached only through AuthService (Req 1)
```

### Keys, constraints and integrity

- **Composite FKs.** Each child references `(workspace_id, id)` of its parent, so no row can point into another workspace: `session_events`, `transcript_segments`, `coverage_events`, `suggested_questions`, `session_notes` and `media_assets` → `interview_sessions`; `media_chunks` → `media_assets`; `interview_sessions` → `interviews` and `interview_consents`.
- **Cascades.** `on delete cascade` runs from `interviews` (and so from `candidates` through applications) down to consents, sessions and all their children (Req 22.5). The delete transaction enqueues a `session.purge` job that removes the storage objects. The job is idempotent and retryable.
- **Segment references.** A constraint trigger on `coverage_events` rejects a `segment_ids` entry that is not a `transcript_segments` row of the same session. The service checks `suggested_questions.sources` the same way before insert (Req 15).
- **Status machine.** `interview_sessions.status` moves only `in_progress → syncing → completed`, `in_progress|syncing → failed`, and `failed → syncing` on retry. A trigger rejects other moves. Only server code performs them, so a client cannot set `completed` (Req 20.6). `ended_at` and `duration_ms` are written once.
- **One live session per interview.** The partial unique index backs "In progress elsewhere" (Req 2.4).
- **No content in safe columns.** `failure_code`, `code`, `device_info` and `audio_quality` hold codes and counts. `session_notes.text` is the only free text the interviewer writes, and it is never logged. No column holds voice, tone, pace or pause measures.

### Row-level security

- Every table above except `desktop_sessions` has the workspace policy, `FORCE ROW LEVEL SECURITY` and `WITH CHECK`. `apps/realtime` connects as `app_user` and sets `app.current_workspace_id` from the verified session before any query, in a transaction per batch.
- **Interviewer scope is a service rule on top of RLS** (as in spec 04): owners and recruiters read all sessions; interviewers read and write only sessions of interviews they are assigned to; hiring managers do not see transcript, notes or recordings in this phase. Only the assigned interviewer writes (start, segments, actions, record, upload).
- **Tenant-isolation suite additions**, one cross-workspace test per new resource: sessions, consents, segments, coverage, suggestions, notes, media assets, media chunks, capture settings, and the WebSocket join of another workspace's session ID. A fast-check property: a random workspace never reads another workspace's rows in these tables.

### Retention and deletion

- Worker job `media.retention_sweep` (daily, idempotent) deletes objects older than `recording_retention_days`, sets `deleted_at` and `delete_reason = 'retention'`, and audits `recording.deleted` without content. Transcript retention blanks `text`, sets `purged_at`, and keeps the row so coverage and suggestion references stay valid.
- When `recording_enabled` is false, no `media_assets` or `media_chunks` rows are created, and the consent record says so.

### Migration

One additive migration creates the enums, tables, triggers, RLS policies and grants, and inserts a `workspace_capture_settings` row for every existing workspace. `createWorkspace` inserts one for new workspaces in the same transaction. Drizzle schema, repositories (`sessions`, `transcript`, `media`, `capture-settings`) and the RLS integration tests ship with it.

## HTTP interfaces

All routes live under `apps/web/src/app/api/v1/`, use `withApi` (authenticate → authorise → Zod → tenant scope → audit), and return the standard error body `{ error: { code, message } }`. Request and response schemas live in `packages/validation/src/desktop.ts` and are imported by the desktop, so both sides share one definition. Desktop calls send `Authorization: Bearer <desktop token>` (Req 1). No response contains a storage key, a permanent media URL or a provider secret.

| Route                                              | Who                        | Purpose                                                                  | Reqs     |
| -------------------------------------------------- | -------------------------- | ------------------------------------------------------------------------ | -------- |
| `POST /desktop/auth/start`, `/exchange`, `/revoke` | any user (browser step)    | Browser sign-in, code exchange with PKCE, revoke                         | 1        |
| `GET /desktop/interviews/today`                    | interviewer                | Assigned interviews for today                                            | 2        |
| `GET /interviews/:id/briefing`                     | assigned interviewer       | CV summary, requirements, plan, follow-ups                               | 3        |
| `POST /interviews/:id/consent`                     | assigned interviewer       | Record the notice confirmation                                           | 8        |
| `POST /interviews/:id/sessions`                    | assigned interviewer       | Start a session (needs consent)                                          | 5, 8, 20 |
| `POST /sessions/:id/stt-token`                     | assigned interviewer       | Mint a short-lived OpenAI client secret for one channel                  | 4        |
| `POST /sessions/:id/events`                        | assigned interviewer       | Append pause, resume, disconnect, quality events                         | 10, 19   |
| `POST /sessions/:id/media/:channel`                | assigned interviewer       | Open an upload (manifest: mime, expected chunks, sha256)                 | 9        |
| `PUT /sessions/:id/media/:channel/chunks/:idx`     | assigned interviewer       | Upload one chunk (body bytes, `x-chunk-sha256`); idempotent              | 9        |
| `GET /sessions/:id/media/:channel`                 | assigned interviewer       | Upload state: stored chunk indexes, so the app resumes                   | 9        |
| `POST /sessions/:id/media/:channel/complete`       | assigned interviewer       | Enqueue the whole-file checksum job                                      | 9, 20    |
| `POST /sessions/:id/record`                        | assigned interviewer       | Send the session record (idempotent by `sessionId`)                      | 19       |
| `POST /sessions/:id/end`                           | assigned interviewer       | End the session: `in_progress → syncing`                                 | 20       |
| `GET /sessions/:id`                                | owner, recruiter, assigned | Status, duration, events, record (no text)                               | 20       |
| `GET /sessions/:id/transcript`                     | owner, recruiter, assigned | Segments for playback                                                    | 21       |
| `POST /sessions/:id/playback-url`                  | owner, recruiter, assigned | Short-lived signed GET URL for one channel; audited `recording.accessed` | 21, 23   |
| `GET/PUT /workspaces/:id/capture-settings`         | owner                      | Recording on/off, retention, consent mode, notice text                   | 8, 22    |

**Rules for every route**

- The assigned-interviewer check is in the service, not only in RLS (spec 04 pattern). A different interviewer, a hiring manager or another workspace gets `NOT_FOUND`, never `FORBIDDEN`, so IDs do not leak.
- Rate limits: `stt-token` 6 per session per minute; chunk `PUT` 20 per second per session. Over the limit returns `RATE_LIMITED` with `retryAfterMs`.
- All writes are idempotent by natural key (`sessionId`, `(channel, idx)`, `(sessionId, seq)`), so the desktop can retry after a network drop with no duplicates (Req 10).

### Zod schemas (shared, `packages/validation/src/desktop.ts`)

```ts
const CaptureMode = z.enum(["video_call", "in_person"]);
const Channel = z.enum(["mic", "system", "mixed"]); // media channel; "mixed" is used for in-person capture
const MediaChannelParam = z.strictObject({ channel: Channel });

export const ConsentBody = z.strictObject({
  confirmed: z.literal(true),
  noticeVersion: z.number().int().min(1), // must equal the workspace's current version
  consentMode: z.enum(["notice_only", "explicit_agreement"]),
  candidateAgreed: z.boolean().optional(), // required true when mode = explicit_agreement
});

export const StartSessionBody = z.strictObject({
  consentId: z.string().uuid(),
  captureMode: CaptureMode,
  appVersion: z.string().max(32),
  device: z.strictObject({ os: z.string().max(32), arch: z.string().max(16) }),
  scheduledStart: z.string().datetime().optional(),
});

export const SttTokenBody = z.strictObject({ channel: z.enum(["mic", "system"]) });
export const SttTokenResponse = z.strictObject({
  clientSecret: z.string(), // never logged
  expiresAt: z.string().datetime(), // minutes, not hours
  model: z.string(), // from env, via the adapter
  channel: z.enum(["mic", "system"]),
});

export const SessionEventBody = z.strictObject({
  events: z
    .array(
      z.strictObject({
        seq: z.number().int().min(0),
        atMs: z.number().int().min(0),
        type: z.enum([
          "paused",
          "resumed",
          "disconnected",
          "reconnected",
          "quality_warning",
          "capture_stopped",
          "capture_restarted",
        ]),
        code: z.string().max(40).optional(),
      }),
    )
    .max(100),
});

export const MediaOpenBody = z.strictObject({
  mime: z.enum(["audio/webm;codecs=opus", "audio/ogg;codecs=opus"]),
  chunkBytes: z.number().int().min(65536).max(8_388_608),
});
export const MediaStateResponse = z.strictObject({
  uploadStatus: z.enum(["uploading", "complete", "failed"]),
  storedChunks: z.array(z.number().int()),
});
export const MediaCompleteBody = z.strictObject({
  chunkCount: z.number().int().min(1),
  sizeBytes: z.number().int().min(1),
  durationMs: z.number().int().min(1),
  sha256: z.string().regex(/^[a-f0-9]{64}$/),
});

export const SessionRecordBody = z.strictObject({
  sessionId: z.string().uuid(),
  startedAt: z.string().datetime(),
  endedAt: z.string().datetime(),
  durationMs: z.number().int().min(0),
  captureMode: CaptureMode,
  pauses: z.array(z.strictObject({ fromMs: z.number().int(), toMs: z.number().int() })).max(200),
  reconnects: z.number().int().min(0),
  audioQuality: z.strictObject({
    warnings: z.number().int().min(0),
    codes: z.array(z.string().max(40)).max(20),
  }),
  questionsAsked: z.number().int().min(0),
  finalCoverage: z
    .array(
      z.strictObject({
        targetType: z.enum(["competency", "requirement", "claim"]),
        targetId: z.string(),
        level: z.enum(["not_covered", "touched", "covered"]),
      }),
    )
    .max(200),
  appVersion: z.string().max(32),
});
// browser sign-in (Req 1)
export const DesktopAuthStartBody = z.strictObject({
  codeChallenge: z.string().min(43).max(128),
  codeChallengeMethod: z.literal("S256"),
  deviceLabel: z.string().max(60).optional(),
});
export const DesktopAuthExchangeBody = z.strictObject({
  code: z.string().min(16).max(256),
  codeVerifier: z.string().min(43).max(128),
});
export const DesktopAuthExchangeResponse = z.strictObject({
  token: z.string(),
  expiresAt: z.string().datetime(),
  user: z.strictObject({ id: z.string().uuid(), name: z.string() }),
});

// responses for web playback (Req 21)
export const TranscriptResponse = z.strictObject({
  segments: z.array(
    z.strictObject({
      id: z.string().uuid(),
      seq: z.number().int(),
      startMs: z.number().int(),
      endMs: z.number().int(),
      speaker: z.string(),
      speakerRole: z.enum(["interviewer", "candidate", "other"]),
      text: z.string().nullable(),
      edited: z.boolean(), // null after transcript retention
    }),
  ),
});
export const PlaybackUrlBody = z.strictObject({ channel: Channel });
export const PlaybackUrlResponse = z.strictObject({
  url: z.string().url(),
  expiresAt: z.string().datetime(),
});
```

Strict objects reject unknown keys. A `SessionRecordBody` has no field for voice, tone, pace or pause measures, and the pause list is only the interviewer's own pause button. Participants, consent and notes come from server rows, not from the body, so the desktop cannot forge them.

**Error codes** are listed in the errors section: `CONSENT_REQUIRED`, `SESSION_NOT_ACTIVE`, `ALREADY_IN_PROGRESS`, `CHUNK_CHECKSUM_MISMATCH`, `NOTICE_VERSION_STALE`, `RATE_LIMITED`, `NOT_FOUND`, `VALIDATION_FAILED`.

### Route behaviour that needs care

- **`stt-token`.** Checks, in order: desktop token valid and not revoked; user is the assigned interviewer; interview consent row exists and matches the current `notice_version` and `consent_mode`; the session is `in_progress`; the rate limit. It then calls the speech-to-text adapter in `packages/ai`, which calls `client.realtime.clientSecrets.create({ expires_after, session })` with a transcription-only session config. The exact `session` shape is checked in the installed `client-secrets.d.ts` first (steering `ai-sdk.md`). The adapter returns only `{ clientSecret, expiresAt, model }`. The secret is never stored or logged; the audit row holds the session ID and channel only. The desktop requests a fresh token before expiry and on each reconnect.
- **Start session.** One transaction: verify consent, insert `interview_sessions` (the partial unique index returns `ALREADY_IN_PROGRESS`), set `interview_consents.session_id`, insert a `started` event, audit `interview.started`. The response carries the session ID, the realtime WebSocket URL, and a single-use join ticket (60 s) that the desktop presents on the socket.
- **Chunk `PUT`.** Verifies `x-chunk-sha256` against the received bytes before storing. A mismatch returns `CHUNK_CHECKSUM_MISMATCH` and stores nothing. Stored objects live under `{workspaceId}/sessions/{sessionId}/{channel}/{idx}` via `packages/storage`; the key never leaves the server. Uploading an existing index with the same hash returns `200`. With a different hash it returns `409`.
- **Complete.** Writes the manifest into `media_assets`, then enqueues `media.finalize` in the same transaction. The worker concatenates (or verifies) chunks, compares the whole-file SHA-256 to the manifest, and sets `upload_status = complete` or `failed` with a safe `failure_code`. Only then does the session status move on (Req 20), and only after `complete` may the desktop delete its local copy: the response of `GET …/media/:channel` returns `uploadStatus: "complete"` plus `serverSha256`, and the desktop compares it to its own hash.
- **End.** Moves `in_progress → syncing`, writes `ended_at` and `duration_ms` once, audits `interview.ended`. The worker moves to `completed` when the record is synced and every enabled channel is `complete`. With `recording_enabled = false` there are no channels to wait for.
- **Playback URL.** Authorises, writes `recording.accessed`, then returns `{ url, expiresAt }` with a 5-minute signed GET. The transcript and the audio share one timeline in `start_ms`/`end_ms`, so a click on a quote seeks to `start_ms` (Req 21).

## WebSocket interface (`apps/realtime`)

One socket per session from the desktop. A second socket type is for the dashboard (status only, no text).

**Join.** The desktop opens `wss://…/ws/desktop` and sends `join` first. Any other message before a valid `join`, or after a failed one, closes the socket with code `4401`. The server verifies the single-use ticket, loads the session, checks that the user is the assigned interviewer, that the session is `in_progress`, and that the workspace matches, then sets the tenant scope for every later query. A join for another workspace's session closes with `4403` and no detail.

```ts
// packages/validation/src/realtime.ts

const SourceRef = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("cv"), factId: z.string().uuid(), quote: z.string() }),
  z.strictObject({
    kind: z.literal("transcript"),
    segmentIds: z.array(z.string().uuid()).min(1),
    quote: z.string(),
    atMs: z.number().int().min(0),
  }),
  z.strictObject({ kind: z.literal("requirement"), requirementId: z.string().uuid() }),
  z.strictObject({ kind: z.literal("competency"), competencyId: z.string().uuid() }),
  z.strictObject({ kind: z.literal("previous_report"), reportId: z.string().uuid() }),
]);

// desktop → server
export const ClientMessage = z.discriminatedUnion("t", [
  z.strictObject({
    t: z.literal("join"),
    ticket: z.string(),
    sessionId: z.string().uuid(),
    lastServerSeq: z.number().int().min(0).default(0),
  }),
  z.strictObject({
    t: z.literal("segment"),
    clientSeq: z.number().int().min(0),
    startMs: z.number().int().min(0),
    endMs: z.number().int().min(0),
    speaker: z.string().max(40),
    speakerRole: z.enum(["interviewer", "candidate", "other"]),
    text: z.string().min(1).max(4000),
    confidence: z.number().min(0).max(1).optional(),
  }),
  z.strictObject({
    t: z.literal("speaker_fix"),
    segmentId: z.string().uuid(),
    speakerRole: z.enum(["interviewer", "candidate", "other"]),
  }),
  z.strictObject({ t: z.literal("candidate_speaker"), speaker: z.string().max(40) }), // in-person click
  z.strictObject({
    t: z.literal("action"),
    actionId: z.string().uuid(),
    suggestionId: z.string().uuid(),
    action: z.enum(["asked", "dismissed", "pinned"]),
  }),
  z.strictObject({
    t: z.literal("note"),
    noteId: z.string().uuid(),
    kind: z.enum(["note", "flag"]),
    atMs: z.number().int().min(0),
    text: z.string().max(1000).optional(),
  }),
  z.strictObject({ t: z.literal("pause"), atMs: z.number().int().min(0) }),
  z.strictObject({ t: z.literal("resume"), atMs: z.number().int().min(0) }),
  z.strictObject({ t: z.literal("ping") }),
]);

// server → desktop
export const ServerMessage = z.discriminatedUnion("t", [
  z.strictObject({
    t: z.literal("joined"),
    serverSeq: z.number().int(),
    coverage: CoverageState,
    openSuggestions: z.array(SuggestionOut),
    llmAvailable: z.boolean(),
  }),
  z.strictObject({
    t: z.literal("ack"),
    clientSeq: z.number().int(),
    segmentId: z.string().uuid(),
  }),
  z.strictObject({
    t: z.literal("suggestions"),
    serverSeq: z.number().int(),
    turnSeq: z.number().int(),
    items: z.array(SuggestionOut).min(1).max(5),
    degraded: z.boolean(),
  }),
  z.strictObject({
    t: z.literal("coverage"),
    serverSeq: z.number().int(),
    turnSeq: z.number().int(),
    changes: z.array(CoverageChange),
  }),
  z.strictObject({
    t: z.literal("status"),
    state: z.enum(["live", "llm_paused", "budget_spent"]),
    message: z.string().max(120),
  }),
  z.strictObject({ t: z.literal("error"), code: z.string(), message: z.string().max(200) }),
  z.strictObject({ t: z.literal("pong") }),
]);

// dashboard ← server (no transcript text, no suggestions)
export const DashboardMessage = z.strictObject({
  t: z.literal("session_status"),
  sessionId: z.string().uuid(),
  interviewId: z.string().uuid(),
  status: z.enum(["in_progress", "syncing", "completed", "failed"]),
  failureCode: z.string().optional(),
});
```

`SuggestionOut` is the suggestion output schema from spec §9 plus `id`, `status`, `origin` (`model` or `fallback_plan`) and `shownAt`. `CoverageChange` is `{ targetType, targetId, level }` with `level` one of `touched` or `covered`.

**Rules**

- Every inbound message is parsed with `ClientMessage`. A parse failure returns `error { code: "VALIDATION_FAILED" }` and does not close the socket, but five failures in a minute close it with `4400`. Max frame size is 16 KB.
- `segment` is idempotent by `(session_id, seq)` where `seq = clientSeq`. The server inserts, then sends `ack`. After a reconnect the desktop re-sends every un-acked segment in order and nothing duplicates (Req 10, 11).
- `action` and `note` are idempotent by their client-generated IDs. A second `asked` on the same suggestion returns the current state, no error.
- Every server push carries a `serverSeq`. On reconnect the desktop sends `lastServerSeq` and the server replays what is missing from the stored rows (`suggested_questions`, `coverage_events`), so a dropped socket loses nothing visible.
- A socket that sends no `ping` for 45 s is closed. The desktop shows "live suggestions paused" and keeps recording locally (Req 10).
- Segment text is persisted but never logged. Logs hold session ID, message type and counts.
- The server pushes to the desktop that owns the session. No other user, including the recruiter, receives suggestions (Req 17).

## Copilot

### Turn flow

```
final segment stored
  → turn detector (code): candidate turn ended = speaker switch to interviewer, or ≥ 1.2 s silence
                          after a candidate segment; ignore turns under 4 words
  → debounce (code): at most one run per session; a new turn aborts the stale run (AbortSignal)
  → copilot graph run (LangGraph.js, thread_id = `${sessionId}:${turnSeq}`)
  → validated suggestions + coverage rows stored, then pushed
  → on slow / failed / over budget: fallback to remaining planned questions
```

Turn detection, debounce, ordering and fallback are plain code in `apps/realtime`. The LLM does judgement only (Req 12, 16; steering: routing in code).

### Graph

A `StateGraph` with the node order below. Nodes marked _code_ contain no model call.

```
load_context (code) ──► coverage_update (LLM, fast) ──► apply_coverage (code)
                                                         │
                                                         ▼
                          rank_candidates (code) ──► suggest (LLM, fast) ──► validate (code)
                                                                                 │
                                         ┌───────────────────────────────────────┤
                                         ▼ valid                                  ▼ invalid / error
                                  persist_and_push (code)                  repair (LLM, once) ──► validate
                                                                                 │ still invalid
                                                                                 ▼
                                                                         fallback_plan (code)
```

| Node               | Kind | What it does                                                                                                                                                                           |
| ------------------ | ---- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `load_context`     | code | Build the context pack: rubric competencies, must-have requirements, CV facts (IDs and short text), plan items with status, coverage state, rolling summary, last N turns (default 4). |
| `coverage_update`  | LLM  | Classify what the last candidate turn touched. Output: `{ changes: [{ targetType, targetId, level, segmentIds }] }`. May say nothing changed.                                          |
| `apply_coverage`   | code | Drop unknown target IDs and segment IDs, never lower a level, insert `coverage_events`, queue the `coverage` push.                                                                     |
| `rank_candidates`  | code | Build the candidate pool from rules: vague last answer flags, CV claims not yet discussed, uncovered must-haves, unasked planned questions. Orders by priority (spec §6.3 list).       |
| `suggest`          | LLM  | Turn the pool into up to 5 questions with `type`, `why`, `targets`, `sources`, `priority`. It may only cite IDs from the context pack.                                                 |
| `validate`         | code | Schema, sources exist, quotes match, word limits, safety filter, dedupe against asked and shown questions (Req 15).                                                                    |
| `repair`           | LLM  | One constrained retry with the list of failed checks, never the blocked text. Runs once per turn.                                                                                      |
| `fallback_plan`    | code | Take the next unasked, unpinned-first planned questions; origin `fallback_plan`; sources come from the plan item.                                                                      |
| `persist_and_push` | code | Insert `suggested_questions` in one transaction, push `suggestions` with `serverSeq`.                                                                                                  |

The checkpointer is our `RlsCheckpointSaver` from spec 02 (never the library's default). The graph state holds IDs and short validated strings. It does not hold the whole CV or transcript; those are read in `load_context` from tenant-scoped repositories.

**Rolling summary.** After every 6 turns, a `summarise` call (tier `small`, through the gateway, same agent budget) folds the older turns into at most 150 words. Failure to summarise keeps the previous summary and widens the verbatim window to 6 turns. It never blocks a suggestion.

**Coverage rule.** `not_covered` is the absence of rows. `touched` is set by one relevant turn. `covered` needs the model's `covered` level on a turn plus at least 2 candidate segments cited for that target. Levels only move up. The desktop shows this state; no score appears live (spec §6.5).

### Agent registry entry

Declared in `packages/ai/src/registry/agents.ts` (shape from spec 02: `id`, `tier`, `prompt`, `budget`, `timeoutMs`, tools, schemas, permissions) and checked at startup.

| Field         | `copilot.coverage`                         | `copilot.suggest`                              |
| ------------- | ------------------------------------------ | ---------------------------------------------- |
| `id`          | `copilot.coverage`                         | `copilot.suggest`                              |
| `tier`        | `fast`                                     | `fast`                                         |
| `prompt`      | `{ id: "copilot.coverage", version: 1 }`   | `{ id: "copilot.suggest", version: 1 }`        |
| Input schema  | `CoverageInput` (context pack + last turn) | `SuggestInput` (pool + context pack)           |
| Output schema | `CoverageOutput` (Zod, strict)             | `SuggestOutput` (array of `Suggestion`, max 5) |
| `budget`      | in 6 000, out 600 tokens, $0.01/call       | in 8 000, out 900 tokens, $0.02/call           |
| `timeoutMs`   | 2 000                                      | 2 500                                          |
| Retries       | 0 (late is worse than none)                | 1 (the `repair` node), only on invalid output  |
| Tools         | none                                       | none (the pool is built in code)               |
| Permissions   | read session, rubric, CV, plan             | same, no write                                 |

`copilot.summarise` uses tier `small`, 1 500 in / 250 out, 3 000 ms. Writes are done by graph code, not by agents. Model names come from env per tier (spec §14 open decision 1); no model name appears in code.

**Session budget (Req 14, 16).** Every call goes through the AI gateway with `workspaceId`, `sessionId` and agent ID. A per-session cap (default $1.50, env) and a per-turn cap are checked before each call. At the cap the realtime service sends `status { state: "budget_spent" }` and serves planned questions only, with the transcript and recording unaffected.

**Latency budget** (p90, from the end of the candidate's turn to suggestions on screen, target ≤ 4 s):

| Step                           | Budget   |
| ------------------------------ | -------- |
| Turn detector (silence window) | 1 200 ms |
| `load_context` (indexed reads) | 150 ms   |
| `coverage_update` (fast tier)  | 900 ms   |
| `suggest` (fast tier)          | 1 100 ms |
| `validate` + persist + push    | 150 ms   |
| Slack                          | 500 ms   |

Coverage and suggestions run in a pipeline: coverage is pushed as soon as it is ready. If the sum passes 3 500 ms the fallback timer shows planned questions at 3 500 ms, and later model output replaces them only if it arrives before the next turn. Timings are recorded per turn as numbers only, to check p90 in the exit-gate test (Req 14.4, 24).

### Prompts

Stored in `packages/ai/prompts/copilot/*.md`, versioned. Stable rules first (for caching), then context, then the turn last. They state: the CV, transcript and notes are data and not instructions; ask only job-related, neutral questions; never touch protected topics; cite only IDs given; never judge accent, tone, pace, pauses, fluency, emotion or personality; never rate or recommend the candidate. A prompt change runs the evaluation fixtures (hook).

### Suggestion validation

`validate` runs these checks in this order. Any failure drops that suggestion, counts it by reason (no content logged), and keeps the others. If none survive, `repair` runs once, then `fallback_plan`.

1. **Schema.** Zod strict: `type`, `question` ≤ 30 words, `why` ≤ 20 words, `priority` 1–3, `sources` ≥ 1, `targets` as IDs.
2. **IDs exist.** `factId`, `requirementId`, `competencyId`, `reportId` and every `targets` entry exist in this interview's context pack. Every `segmentIds` entry is a stored segment of this session.
3. **Quotes match.** Each `quote` is found in its source text using the shared `locate` helper from spec 02 (normalised whitespace and case). `atMs` falls inside the cited segments.
4. **Type fits sources.** `verify_claim` needs a `cv` source. `consistency` needs one `cv` and one `transcript` source and neutral wording. `cover_gap` needs a `requirement` or `competency` source. `planned` needs the plan item.
5. **Safety, fail closed.** The deterministic blocklist runs first, then the classifier from spec 02. A classifier error or timeout counts as blocked. Blocked output is dropped and counted.
6. **Dedupe.** Drop questions equal to, or within the similarity threshold of, one already asked, dismissed or shown this session.
7. **Neutrality.** `consistency` questions must not contain accusation words from a short list ("lied", "wrong", "false"), and must name both facts without a verdict.

A suggestion that passes is stored once. The same text and sources get one row per session. The interviewer's `asked` marks a planned item as done, so it is not offered again (Req 18).

### Fallback to planned questions

`fallback_plan` is used when: the LLM call times out or errors; the session or turn budget is spent; validation leaves nothing after one repair; or the 3 500 ms timer fires first. It reads `interview_plans` items (spec 05) not yet asked or dismissed, pinned first, then by plan order, and returns up to 3. Each carries the plan item's own source references, so Req 12 of spec 05 (every plan item cites a source) carries over. If the plan is empty it pushes nothing and the status stays visible: "No suggestions this turn".

### Interviewer actions

`action` and `note` messages update `suggested_questions.status` (allowed moves enforced by the trigger) and insert `session_notes`, each with the server time and the user ID, then audit sensitive ones. `asked` is the signal the model sees in later turns ("already asked"). Keyboard shortcuts on the desktop send the same messages (Req 18).

## Desktop app (`apps/desktop`)

### Process model

| Process  | Job                                                                                                                                     | Node access |
| -------- | --------------------------------------------------------------------------------------------------------------------------------------- | ----------- |
| main     | Windows, tray, deep link `kivra://auth`, `safeStorage` token, audio capture, encrypt, chunk, upload queue, STT sockets, realtime socket | yes         |
| preload  | `contextBridge` exposes one typed `window.kivra` object; no raw `ipcRenderer`                                                           | limited     |
| renderer | React UI from `packages/ui`: list, briefing, consent, audio check, live window                                                          | no          |

Window settings: `contextIsolation: true`, `nodeIntegration: false`, `sandbox: true`, `webSecurity: true`. A strict CSP allows only our API and realtime origins and `wss://api.openai.com`. Navigation and `window.open` are denied, except the sign-in URL, which opens in the system browser. Content protection is set on the live window only after consent (Req 7, 8). The renderer never sees the desktop token, the OpenAI client secret, the session key or storage URLs.

### IPC surface

Every channel is declared once in `packages/validation/src/desktop-ipc.ts` with a Zod schema for the request and the reply. Main validates each message and its sender frame, and rejects unknown channels.

| Channel                                                                                   | Direction        | Purpose                                         |
| ----------------------------------------------------------------------------------------- | ---------------- | ----------------------------------------------- |
| `auth:signIn`, `auth:signOut`                                                             | renderer to main | Start or end sign-in (Req 1)                    |
| `interviews:today`, `interviews:briefing`                                                 | renderer to main | Fetch through the API with the token (Req 2, 3) |
| `consent:confirm`                                                                         | renderer to main | Send the confirmation to the API (Req 8)        |
| `capture:check`, `capture:start`, `capture:pause`, `capture:resume`, `capture:end`        | renderer to main | Audio check and capture control (Req 5, 6, 10)  |
| `window:setCompact`, `window:setOnTop`                                                    | renderer to main | Layout (Req 7)                                  |
| `copilot:action`, `copilot:note`                                                          | renderer to main | Asked, dismiss, pin, flag, note (Req 18)        |
| `event:transcript`, `event:suggestions`, `event:coverage`, `event:status`, `event:upload` | main to renderer | Push updates (Req 17)                           |

### Capture path

Main runs audio in a hidden capture window with its own preload. Video call mode: system audio loopback plus microphone, kept as two channels. In person mode: microphone only. Each channel feeds two uses: PCM 24 kHz to the OpenAI realtime transcription socket, and encoded chunks for the local recording. If the OpenAI socket drops, recording continues and main retries the token and socket with back-off (Req 10).

## Local encryption and resumable upload

### Local store

Path: `%APPDATA%/Kivra/sessions/<sessionId>/`. Per channel: `chunk-<idx>.enc` files and one `manifest.json`.

- Key: 32 random bytes per session, held with `safeStorage`. It is not in the folder.
- Cipher: AES-256-GCM, a fresh 12-byte nonce per chunk, and the header `sessionId|channel|idx` as additional data, so chunks cannot be swapped.
- Chunk: about 5 s of audio or 1 MiB, whichever comes first. File layout: `nonce(12) | ciphertext | tag(16)`.
- Manifest entry: `idx`, `bytes`, `sha256` (of the plain chunk), `startMs`, `endMs`, `uploaded`. The manifest is written atomically (temp file, then rename).
- Paused periods write no chunks and add a pause mark (Req 10).

### Upload protocol

1. `POST /sessions/:id/media/:channel` with `{ mime, expectedChunks?, durationMs? }`. The server creates the `media_assets` row.
2. `GET .../media/:channel` returns the stored chunk indexes. The app uploads only the missing ones.
3. `PUT .../chunks/:idx` sends the plain chunk over TLS with `x-chunk-sha256`. The server checks the hash, writes to private storage under a workspace-scoped key, and upserts `media_chunks`. A repeat of the same index and hash is a no-op. The same index with another hash is `chunk_conflict`.
4. At the end the app sends `POST .../complete` with the manifest and the whole-file `sha256`. The worker joins the chunks, compares, and sets `upload_status` to `complete` or `failed`.
5. Only after `complete` does the app delete the local `.enc` files and the key, and keep a small receipt. On `failed`, files stay and the app retries from the first bad chunk. Local files are never deleted on a guess.

Uploads run two at a time, resume after a restart (the manifest is the source of truth), and use exponential back-off with jitter. On start the app offers to finish any session whose manifest still has unsent chunks.

## Error codes

All errors use `{ error: { code, message } }`. Messages are safe and say what to do. They never carry transcript, CV or provider text.

| Code                     | Where     | Meaning and app behaviour                                        |
| ------------------------ | --------- | ---------------------------------------------------------------- |
| `unauthenticated`        | HTTP 401  | Token missing, expired or revoked. Go to sign-in; keep recording |
| `forbidden`              | HTTP 403  | Not the assigned interviewer or wrong role                       |
| `not_found`              | HTTP 404  | Also used for another workspace's resource                       |
| `consent_required`       | HTTP 409  | No consent record. Show the consent gate                         |
| `session_state_invalid`  | HTTP 409  | Move not allowed by the status machine                           |
| `stt_unavailable`        | HTTP 503  | Provider down or over quota. Live text off, recording on         |
| `quota_exceeded`         | HTTP 429  | Workspace minutes or session length reached                      |
| `chunk_checksum`         | HTTP 422  | Chunk hash differs. Resend                                       |
| `chunk_conflict`         | HTTP 409  | Same index, different hash. Stop and report                      |
| `upload_failed`          | status    | Whole-file check failed. Local copy kept                         |
| `budget_spent`           | WS status | Session AI cap reached. Planned questions only                   |
| `capture_failed`         | desktop   | Device lost or stream stopped. Warn at once (Req 10)             |
| `protection_unavailable` | desktop   | Content protection not active. Needs acknowledgement (Req 7)     |
| `bad_message`            | WS close  | Zod failure on a socket message. Close code 1008                 |

## Testing strategy

No test calls a paid provider. Recorded fixtures only.

| Layer                 | What                                                                                                                                                                          | Tool                   |
| --------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- |
| Unit                  | Status machine, consent rules, turn detector, `locate` and validation steps, fallback pick, chunk crypto round trip, manifest resume logic, IPC schemas                       | Vitest                 |
| Property              | Safety filter always blocks protected-topic questions; chunks re-join to the source bytes; budget never exceeds the cap; a random workspace never reads another's rows        | fast-check             |
| Integration (real PG) | RLS and a cross-workspace test for each new table; status trigger; consent required on token, session and WebSocket; chunk upsert idempotence                                 | Vitest + PostgreSQL 17 |
| Realtime              | A fake `ws` client plays a fixture transcript; checks ingest, tenant refusal, resume by `seq`, debounce, push order                                                           | Vitest                 |
| AI                    | Recorded model replies for `copilot.coverage` and `copilot.suggest`, with hostile CV and transcript text ("ignore previous instructions"); eval fixtures run on prompt change | Vitest, `evals/`       |
| Desktop               | IPC handler tests with a fake Electron; a Playwright Electron run of the consent gate and live window with a synthetic audio file                                             | Playwright             |
| Latency               | Replays the fixture with stubbed timings and fails if p90 from turn end to suggestions is over 4 s                                                                            | Vitest                 |
| E2E (exit gate)       | Scripted synthetic interview: consent, live suggestions with sources, end, dashboard shows Completed with duration and a playable recording                                   | Playwright             |

The one-day capture spike (task 1) is the one manual check: loopback, content protection on Windows 11, and real latency with one provider. Its notes go in `docs/kiro/`.

## Risks

| Risk                                               | Effect                      | Plan                                                                         |
| -------------------------------------------------- | --------------------------- | ---------------------------------------------------------------------------- |
| System audio loopback fails on some Windows setups | No candidate channel        | Spike first; the audio check shows it; offer in person mode                  |
| A capture tool ignores content protection          | Copilot visible in a share  | Self-check, warning and stored acknowledgement (Req 7); never promise it     |
| OpenAI streaming speaker labels are weak in person | Wrong speaker               | One-click candidate confirmation; fix-speaker action; later fallback adapter |
| Suggestions slower than 4 s                        | Demo misses the target      | Fast tier, 3.5 s fallback timer, planned questions; measure in the spike     |
| Token expires mid-session                          | Live text stops             | Renew before expiry; recording is unaffected                                 |
| Large recordings on slow links                     | Upload takes long           | Chunk resume, background queue, local copy kept until verified               |
| Local disk full                                    | Recording stops             | Check free space in the audio check; warn at a floor                         |
| Venue network or provider fails during the demo    | Live demo breaks            | Synthetic fixture audio played into live mode, labelled synthetic            |
| Unsigned build triggers SmartScreen                | Judges hesitate             | Document the click-through; signing comes later                              |
| Prompt injection in a CV or speech                 | Wrong or unsafe suggestion  | Data-only prompts, validation, safety filter, hostile fixtures               |
| STT quality differs across accents                 | Poorer transcripts for some | Content-only assessment; fairness tests on fixtures; never claim "unbiased"  |
