import { z } from "zod";
import {
  CompetencySourceRef,
  CvSourceRef,
  PlanItemSourceRef,
  PreviousReportSourceRef,
  RequirementSourceRef,
} from "./sources";

/**
 * Live copilot contracts (spec 06 design "Key schemas"), shared by web, realtime, desktop and the
 * live panels. Spec 05's `SourceRef` stays the plan's union (its validator accepts only plan
 * kinds); the live union adds `transcript` and `kb_chunk` on top of the same members, so a plan
 * source is always a valid live source and never the other way round.
 */

export const TranscriptSourceRef = z.strictObject({
  kind: z.literal("transcript"),
  segmentIds: z.array(z.uuid()).min(1).max(10),
  quote: z.string().min(1).max(400),
  atMs: z.int().min(0),
});

export const KbChunkSourceRef = z.strictObject({
  kind: z.literal("kb_chunk"),
  chunkId: z.uuid(),
  quote: z.string().min(1).max(400),
});

export const LiveSourceRef = z.discriminatedUnion("kind", [
  CvSourceRef,
  RequirementSourceRef,
  CompetencySourceRef,
  PlanItemSourceRef,
  PreviousReportSourceRef,
  TranscriptSourceRef,
  KbChunkSourceRef,
]);
export type LiveSourceRef = z.infer<typeof LiveSourceRef>;

/** "What a good answer includes" on a live suggestion (≤ 25 words, checked in code). */
export const LiveKeyPoint = z.strictObject({
  text: z.string().min(1).max(160),
  sources: z.array(LiveSourceRef).min(1).max(3),
});
export type LiveKeyPoint = z.infer<typeof LiveKeyPoint>;

export const SUGGESTION_TYPES = [
  "follow_up",
  "verify_claim",
  "cover_gap",
  "consistency",
  "planned",
] as const;
export const SuggestionType = z.enum(SUGGESTION_TYPES);
export type SuggestionType = z.infer<typeof SuggestionType>;

export const SUGGESTION_ORIGINS = [
  "model",
  "repair",
  "claims",
  "fallback_plan",
  "fallback_requirement",
] as const;
export const SuggestionOrigin = z.enum(SUGGESTION_ORIGINS);
export type SuggestionOrigin = z.infer<typeof SuggestionOrigin>;

export const SUGGESTION_STATUSES = ["shown", "asked", "dismissed", "pinned"] as const;
export const SuggestionStatus = z.enum(SUGGESTION_STATUSES);
export type SuggestionStatus = z.infer<typeof SuggestionStatus>;

/** One suggested question (FR-511). No score, rating or verdict field exists on it. */
export const Suggestion = z.strictObject({
  type: SuggestionType,
  question: z.string().min(1).max(300), // ≤ 30 words, checked in code
  why: z.string().min(1).max(200), // ≤ 20 words, checked in code
  targets: z.array(z.string().max(64)).max(5),
  sources: z.array(LiveSourceRef).min(1).max(5),
  keyPoints: z.array(LiveKeyPoint).max(4), // 3–4 expected; fewer → "Limited guidance"
  priority: z.union([z.literal(1), z.literal(2), z.literal(3)]),
});
export type Suggestion = z.infer<typeof Suggestion>;

export const SuggestionOut = Suggestion.extend({
  id: z.uuid(),
  status: SuggestionStatus,
  origin: SuggestionOrigin,
  shownAt: z.iso.datetime(),
});
export type SuggestionOut = z.infer<typeof SuggestionOut>;

export const COVERAGE_TARGET_TYPES = ["competency", "requirement", "claim"] as const;
export const CoverageTargetType = z.enum(COVERAGE_TARGET_TYPES);
export type CoverageTargetType = z.infer<typeof CoverageTargetType>;

/** Live coverage: `not_covered`, `touched`, `covered`. No quality measure (Req 16). */
export const LIVE_COVERAGE_LEVELS = ["not_covered", "touched", "covered"] as const;
export const LiveCoverageLevel = z.enum(LIVE_COVERAGE_LEVELS);
export type LiveCoverageLevel = z.infer<typeof LiveCoverageLevel>;

export const CoverageItem = z.strictObject({
  targetType: CoverageTargetType,
  targetId: z.string().min(1).max(64),
  level: LiveCoverageLevel,
  source: z.enum(["ai", "manual"]),
});
export type CoverageItem = z.infer<typeof CoverageItem>;

export const CLAIM_KINDS = [
  "employer",
  "role_title",
  "date",
  "duration",
  "team_size",
  "technology",
  "project_scope",
] as const;
export const ClaimKind = z.enum(CLAIM_KINDS);
export type ClaimKind = z.infer<typeof ClaimKind>;

/** A factual claim from the transcript (FR-521). Never an opinion, feeling or plan. */
export const Claim = z.strictObject({
  kind: ClaimKind,
  subject: z.string().min(1).max(120),
  value: z.string().min(1).max(200),
  quote: z.string().min(1).max(400),
  segmentIds: z.array(z.uuid()).min(1).max(10),
});
export type Claim = z.infer<typeof Claim>;

export const CHANNELS = ["mic", "system", "synthetic"] as const;
export const Channel = z.enum(CHANNELS);
export type Channel = z.infer<typeof Channel>;

export const SPEAKER_ROLES = ["interviewer", "candidate", "other"] as const;
export const SpeakerRole = z.enum(SPEAKER_ROLES);
export type SpeakerRole = z.infer<typeof SpeakerRole>;

export const SESSION_STATUSES = ["in_progress", "syncing", "completed", "failed"] as const;
export const SessionStatus = z.enum(SESSION_STATUSES);
export type SessionStatus = z.infer<typeof SessionStatus>;

export const SESSION_KINDS = ["interview", "practice"] as const;
export type SessionKind = (typeof SESSION_KINDS)[number];

export const CAPTURE_MODES = ["video_call", "in_person", "browser"] as const;
export type CaptureMode = (typeof CAPTURE_MODES)[number];

export const COPILOT_STATES = [
  "live",
  "fallback_only",
  "budget_spent",
  "ai_off",
  "paused",
] as const;
export type CopilotState = (typeof COPILOT_STATES)[number];

/** Practice weak spots (Req 30.3). */
export const WeakSpot = z.discriminatedUnion("kind", [
  z.strictObject({ kind: z.literal("vague_answer") }),
  z.strictObject({ kind: z.literal("cv_contradiction") }),
  z.strictObject({ kind: z.literal("self_contradiction") }),
  z.strictObject({ kind: z.literal("unknown_requirement"), requirementId: z.uuid() }),
]);
export type WeakSpot = z.infer<typeof WeakSpot>;
