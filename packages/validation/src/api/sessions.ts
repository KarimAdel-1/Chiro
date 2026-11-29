import { z } from "zod";
import { CoverageTargetType, SessionStatus } from "../live";
import { KeyPoint, SourceRef } from "../sources";

/**
 * Desktop session HTTP contracts (spec 06 design "HTTP interfaces"). Strict objects: unknown keys
 * are errors. Participants, consent details, notes and suggestions come from server rows, never
 * from request bodies. No schema here has a transcript, audio, voice, tone, pace, score or rating
 * field.
 */

const sha256 = z.string().regex(/^[a-f0-9]{64}$/);
export const MediaChannel = z.enum(["mic", "system"]);
export type MediaChannel = z.infer<typeof MediaChannel>;

export const ConsentBody = z.strictObject({
  noticeVersionId: z.uuid(), // must be the current version, else NOTICE_CHANGED
  outcome: z.enum(["confirmed", "declined"]),
  candidateAgreement: z.enum(["agreed", "declined"]).optional(), // explicit agreement only
}); // the consent mode comes from the notice version, never from the body
export type ConsentBody = z.infer<typeof ConsentBody>;

export const StartSessionBody = z.strictObject({
  consentId: z.uuid(),
  captureMode: z.enum(["video_call", "in_person"]),
  appVersion: z.string().min(1).max(32),
  device: z.strictObject({ os: z.string().max(32), arch: z.string().max(16) }),
});
export type StartSessionBody = z.infer<typeof StartSessionBody>;

export const SttTokenBody = z.strictObject({ channel: MediaChannel });
export type SttTokenBody = z.infer<typeof SttTokenBody>;

/** A short-lived client secret for one channel. The provider key never leaves the server. */
export const SttTokenResponse = z.strictObject({
  token: z.string().min(1),
  expiresAt: z.iso.datetime(),
  model: z.string().min(1),
  /** "fake" tokens come from the fake minter (AI_FAKE=1) and open no provider connection. */
  mode: z.enum(["live", "fake"]),
});
export type SttTokenResponse = z.infer<typeof SttTokenResponse>;

export const SESSION_EVENT_TYPES = [
  "started",
  "paused",
  "resumed",
  "disconnected",
  "reconnected",
  "quality_warning",
  "capture_stopped",
  "capture_restarted",
  "ended",
] as const;

export const SessionEventsBody = z.strictObject({
  events: z
    .array(
      z.strictObject({
        seq: z.int().min(0),
        atMs: z.int().min(0),
        type: z.enum(SESSION_EVENT_TYPES),
        code: z
          .string()
          .regex(/^[a-z0-9_]{1,40}$/)
          .optional(),
      }),
    )
    .min(1)
    .max(100),
});
export type SessionEventsBody = z.infer<typeof SessionEventsBody>;

export const ChunkUrlsBody = z.strictObject({
  chunks: z
    .array(
      z.strictObject({
        idx: z.int().min(0).max(100_000),
        sizeBytes: z
          .int()
          .min(1)
          .max(4 * 1024 * 1024),
        sha256,
      }),
    )
    .min(1)
    .max(20),
});
export type ChunkUrlsBody = z.infer<typeof ChunkUrlsBody>;

export const ChunkUrlsResponse = z.strictObject({
  chunks: z.array(
    z.discriminatedUnion("state", [
      z.strictObject({
        idx: z.int(),
        state: z.literal("upload"),
        url: z.url(),
        expiresAt: z.iso.datetime(),
      }),
      z.strictObject({ idx: z.int(), state: z.literal("stored") }),
    ]),
  ),
});
export type ChunkUrlsResponse = z.infer<typeof ChunkUrlsResponse>;

export const MediaCompleteBody = z.strictObject({
  chunkCount: z.int().min(1),
  sizeBytes: z.int().min(1),
  durationMs: z.int().min(1),
  manifestSha256: sha256, // SHA-256 over the ordered chunk hashes
});
export type MediaCompleteBody = z.infer<typeof MediaCompleteBody>;

export const MediaStateResponse = z.strictObject({
  channel: MediaChannel,
  uploadStatus: z.enum(["uploading", "complete", "failed"]),
  verified: z.int().min(0),
  missing: z.array(z.int().min(0)).max(10_000),
  manifestSha256: sha256.nullable(),
});
export type MediaStateResponse = z.infer<typeof MediaStateResponse>;

export const SessionRecordBody = z.strictObject({
  consentId: z.uuid(), // must equal the session's bound consent, else CONSENT_MISMATCH
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime(),
  durationMs: z.int().min(0),
  captureMode: z.enum(["video_call", "in_person"]),
  pauses: z.array(z.strictObject({ fromMs: z.int(), toMs: z.int() })).max(200),
  reconnects: z.int().min(0),
  audioQuality: z.strictObject({
    warnings: z.int().min(0),
    codes: z.array(z.string().max(40)).max(20),
  }),
  screenShareWarningAcknowledged: z.boolean().nullable(),
  questionsAsked: z.int().min(0),
  finalCoverage: z
    .array(
      z.strictObject({
        targetType: CoverageTargetType,
        targetId: z.string().max(64),
        level: z.enum(["not_covered", "touched", "covered"]),
        source: z.enum(["ai", "manual"]),
      }),
    )
    .max(200),
  flags: z.int().min(0),
  notes: z.int().min(0),
  appVersion: z.string().max(32),
}); // no field for transcript text, audio, voice, tone, pace or pause measures
export type SessionRecordBody = z.infer<typeof SessionRecordBody>;

export const EmptyBody = z.strictObject({});

export const PlaybackUrlBody = z.strictObject({ channel: MediaChannel });
export type PlaybackUrlBody = z.infer<typeof PlaybackUrlBody>;

/** Session status and record for the dashboard (D15: hiring managers get this, no text). */
export const SessionView = z.strictObject({
  id: z.uuid(),
  kind: z.enum(["interview", "practice"]),
  interviewId: z.uuid().nullable(),
  status: SessionStatus,
  failureCode: z.string().nullable(),
  captureMode: z.enum(["video_call", "in_person", "browser"]),
  recordingEnabled: z.boolean(),
  startedAt: z.iso.datetime(),
  endedAt: z.iso.datetime().nullable(),
  durationMs: z.int().nullable(),
  questionsAsked: z.int().nullable(),
  consent: z
    .strictObject({
      recordedBy: z.string(),
      recordedAt: z.iso.datetime(),
      noticeVersion: z.int(),
      mode: z.enum(["notice_only", "explicit_agreement"]),
    })
    .nullable(),
});
export type SessionView = z.infer<typeof SessionView>;

/**
 * The interviewer-only briefing (Req 3). Reads specs 04 and 05; no score, rating, ranking or
 * recommendation field. AI-written text carries `ai: true`.
 */
export const BriefingView = z.strictObject({
  interview: z.strictObject({
    id: z.uuid(),
    scheduledAt: z.iso.datetime(),
    plannedDurationMin: z.int(),
    roundLabel: z.string(),
  }),
  candidate: z.strictObject({
    name: z.string(),
    summary: z.string().nullable(),
    facts: z.array(z.strictObject({ factId: z.string(), text: z.string().max(400) })).max(40),
  }),
  role: z.strictObject({
    title: z.string(),
    mustHaves: z.array(z.strictObject({ id: z.uuid(), text: z.string() })).max(40),
    /** Every requirement and rubric competency by name, for the copilot's source chips. */
    targets: z
      .array(z.strictObject({ id: z.uuid(), text: z.string() }))
      .max(80)
      .optional(),
  }),
  plan: z
    .strictObject({
      items: z
        .array(
          z.strictObject({
            id: z.uuid(),
            question: z.string(),
            why: z.string().nullable(),
            ai: z.boolean(),
            sources: z.array(SourceRef),
            keyPoints: z.array(KeyPoint),
          }),
        )
        .max(20),
    })
    .nullable(), // null → "No plan yet" (D10)
  followUps: z.array(z.strictObject({ text: z.string(), reportId: z.uuid() })).max(20),
  notice: z.strictObject({
    versionId: z.uuid(),
    version: z.int(),
    consentMode: z.enum(["notice_only", "explicit_agreement"]),
    recordingEnabled: z.boolean(),
    noticeText: z.string(),
    readAloudScript: z.string(),
  }),
});
export type BriefingView = z.infer<typeof BriefingView>;

export const CaptureSettingsBody = z.strictObject({
  noticeText: z.string().min(1).max(4_000),
  readAloudScript: z.string().min(1).max(4_000),
  invitationLine: z.string().min(1).max(500),
  consentMode: z.enum(["notice_only", "explicit_agreement"]),
  recordingEnabled: z.boolean(),
  recordingRetentionDays: z.int().min(1).max(3_650),
  transcriptRetentionDays: z.int().min(1).max(3_650),
  practiceRetentionDays: z.int().min(1).max(90),
  practiceSessionCapUsd: z.number().min(0).max(20),
  practiceDailyCapUsd: z.number().min(0).max(500),
  liveMinutesQuotaMonth: z.int().min(0).max(1_000_000).nullable(),
  sessionMaxMinutes: z.int().min(10).max(600),
});
export type CaptureSettingsBody = z.infer<typeof CaptureSettingsBody>;
