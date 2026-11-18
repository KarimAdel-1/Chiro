import {
  countWords,
  GENERATE_MORE_MAX,
  PLAN_QUESTION_COUNT_MIN,
  PLAN_QUESTION_LIMIT,
  PLAN_WORD_LIMITS,
  PLANNED_DURATION_MAX,
  PLANNED_DURATION_MIN,
} from "@ii/shared";
import { z } from "zod";
import { ProfileFactId } from "./candidates";
import {
  CvSourceRef,
  KeyPoint,
  PlanItemSourceRef,
  RequirementSourceRef,
  SourceRef,
} from "../sources";

/**
 * API contracts for interviews and prep plans (spec 05 design "API" and "Data model").
 * Request bodies are strict: an unknown field (for example `rubricVersionId` on an update) is a
 * 400, never ignored. No schema here has a field for a score, rating, verdict or ranking.
 */

/* ------------------------------------------------------------------------- statuses (A1, A10) */

/** All six values; the database enum `interview_status` uses the same list. Spec 05 writes only
 * `scheduled` and `cancelled`; spec 06 writes the others. */
export const INTERVIEW_STATUSES = [
  "scheduled",
  "in_progress",
  "syncing",
  "completed",
  "failed",
  "cancelled",
] as const;
export const InterviewStatus = z.enum(INTERVIEW_STATUSES);
export type InterviewStatus = z.infer<typeof InterviewStatus>;

/** Generation status, derived from the latest linked workflow run (no status column). */
export const PREP_STATUSES = ["none", "queued", "running", "ready", "failed"] as const;
export const PrepStatus = z.enum(PREP_STATUSES);
export type PrepStatus = z.infer<typeof PrepStatus>;

export const PrepStatusView = z.strictObject({
  status: PrepStatus,
  /** A safe reason code (`PREP_*`, `AI_BUDGET_EXCEEDED`, `ai_busy`, …), never a message. */
  errorCode: z
    .string()
    .regex(/^[A-Za-z][A-Za-z0-9_]{2,40}$/)
    .optional(),
  updatedAt: z.iso.datetime(),
});
export type PrepStatusView = z.infer<typeof PrepStatusView>;

export const PLAN_ITEM_ORIGINS = ["ai", "human", "template", "seed"] as const;
export const PlanItemOrigin = z.enum(PLAN_ITEM_ORIGINS);
export type PlanItemOrigin = z.infer<typeof PlanItemOrigin>;

export const PLAN_QUESTION_KINDS = ["technical", "behavioural"] as const;
export const PlanQuestionKind = z.enum(PLAN_QUESTION_KINDS);
export type PlanQuestionKind = z.infer<typeof PlanQuestionKind>;

export const PLAN_TARGET_TYPES = ["requirement", "competency"] as const;
export const PlanTargetType = z.enum(PLAN_TARGET_TYPES);
export type PlanTargetType = z.infer<typeof PlanTargetType>;

/** CV coverage per requirement (D5). `none` shows as "No evidence in the CV". */
export const COVERAGE_LEVELS = ["strong", "partial", "none"] as const;
export const CoverageLevel = z.enum(COVERAGE_LEVELS);
export type CoverageLevel = z.infer<typeof CoverageLevel>;

export const PLAN_MODES = ["generate", "more", "regenerate"] as const;
export const PlanMode = z.enum(PLAN_MODES);
export type PlanMode = z.infer<typeof PlanMode>;

/* --------------------------------------------------------------------------------- helpers */

const words = (max: number) => (v: string) => countWords(v) <= max;

const optionalText = (max: number) =>
  z
    .string()
    .trim()
    .max(max)
    .transform((v) => (v === "" ? null : v))
    .nullable()
    .optional();

/** Round type keys, like pipeline stage keys. */
export const RoundTypeKey = z
  .string()
  .regex(/^[a-z][a-z0-9_]{1,39}$/, "Use lowercase letters, digits and underscores");

export const PlannedDurationMin = z.int().min(PLANNED_DURATION_MIN).max(PLANNED_DURATION_MAX);
export const QuestionCount = z.int().min(PLAN_QUESTION_COUNT_MIN).max(PLAN_QUESTION_LIMIT);
export const MixTechnicalPct = z.int().min(0).max(100).multipleOf(10);
const Revision = z.int().min(1);

/** A question as a person types it (Req 6.3): at most 30 words. */
export const QuestionText = z
  .string()
  .trim()
  .min(1, "Write the question")
  .max(400)
  .refine(words(PLAN_WORD_LIMITS.question), "Use at most 30 words");
/** Why the question is worth asking: at most 20 words; may be empty for a human question. */
export const WhyText = z
  .string()
  .trim()
  .max(300)
  .refine(words(PLAN_WORD_LIMITS.why), "Use at most 20 words");
/** A key point as written or edited by a person: the shared `KeyPoint`, at most 25 words. */
export const KeyPointInput = KeyPoint.refine(
  (k) => countWords(k.text) <= PLAN_WORD_LIMITS.keyPoint,
  "Use at most 25 words",
);
/** 3 to 4 after validation; empty means "Key points unavailable" (Req 9.2). */
export const KeyPointList = z.array(KeyPointInput).max(4);

/* ------------------------------------------------------------------------------ interviews */

export const PlanSettings = z.strictObject({
  questionCount: QuestionCount,
  mixTechnicalPct: MixTechnicalPct,
});
export type PlanSettings = z.infer<typeof PlanSettings>;

const interviewerIds = z
  .array(z.uuid())
  .min(1, "Assign at least one interviewer")
  .max(8)
  .refine((ids) => new Set(ids).size === ids.length, "Each interviewer can appear only once");

export const ScheduleInterview = z.strictObject({
  applicationId: z.uuid(),
  roundType: RoundTypeKey,
  /** ISO 8601 with an offset; stored as UTC. */
  scheduledAt: z.iso.datetime({ offset: true }),
  /** Defaults from the round type in the service (Req 2.1). */
  plannedDurationMin: PlannedDurationMin.optional(),
  interviewerIds,
  note: optionalText(1_000),
  plan: PlanSettings.optional(),
});
export type ScheduleInterview = z.infer<typeof ScheduleInterview>;

/** Reschedule or reassign (Req 2.5). The rubric version can't be changed here. */
export const UpdateInterview = z
  .strictObject({
    roundType: RoundTypeKey,
    scheduledAt: z.iso.datetime({ offset: true }),
    plannedDurationMin: PlannedDurationMin,
    interviewerIds,
    note: optionalText(1_000),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, "Nothing to update");
export type UpdateInterview = z.infer<typeof UpdateInterview>;

export const CancelInterview = z.strictObject({});
export type CancelInterview = z.infer<typeof CancelInterview>;

export const InterviewListQuery = z.strictObject({
  status: InterviewStatus.optional(),
  roleId: z.uuid().optional(),
  /** One application's interviews (the candidate drawer's "Next interview"). */
  applicationId: z.uuid().optional(),
  from: z.iso.datetime({ offset: true }).optional(),
  to: z.iso.datetime({ offset: true }).optional(),
  cursor: z.string().max(200).optional(),
});
export type InterviewListQuery = z.infer<typeof InterviewListQuery>;

/* ---------------------------------------------------------------------- plan JSON (stored) */

/** Coverage of one requirement by the CV. A `none` entry cites its requirement only. */
export const CoverageEntry = z.strictObject({
  requirementId: z.uuid(),
  level: CoverageLevel,
  note: z.string().max(400).refine(words(PLAN_WORD_LIMITS.coverageNote), "Use at most 40 words"),
  sources: z.array(SourceRef).min(1).max(5),
});
export type CoverageEntry = z.infer<typeof CoverageEntry>;

/** A claim to verify: the claim text is the stored fact text, never model text (S5). */
export const PlanClaim = z.strictObject({
  factId: ProfileFactId,
  reason: z
    .string()
    .min(1)
    .max(300)
    .refine(words(PLAN_WORD_LIMITS.claimReason), "Use at most 20 words"),
  sources: z.array(CvSourceRef).length(1),
});
export type PlanClaim = z.infer<typeof PlanClaim>;

export const PlanGap = z.strictObject({
  requirementId: z.uuid(),
  sources: z.array(RequirementSourceRef).length(1),
});
export type PlanGap = z.infer<typeof PlanGap>;

/** A question of an earlier round not marked asked (Req 4.9); text is the earlier item's. */
export const CarryOverItem = z.strictObject({
  kind: z.literal("question_not_asked"),
  planItemId: z.uuid(),
  fromInterviewId: z.uuid(),
  sources: z.array(PlanItemSourceRef).length(1),
});
export type CarryOverItem = z.infer<typeof CarryOverItem>;

export const DROP_REASONS = [
  "UNKNOWN_ID",
  "QUOTE_NOT_FOUND",
  "NO_SOURCE",
  "BLOCKED",
  "TOO_LONG",
  "DUPLICATE",
] as const;
export type DropReason = (typeof DROP_REASONS)[number];

const count = z.int().min(0);

/** Record of the last persisted run. Counts only, no content (Req 5.5, 16.4). */
export const PlanGeneration = z.strictObject({
  origin: z.enum(["ai", "seed"]),
  workflowRunId: z.uuid().optional(),
  mode: PlanMode,
  agents: z
    .array(
      z.strictObject({
        id: z.string().min(1).max(80),
        version: z.int().min(1),
        prompt: z.string().min(1).max(80),
        promptVersion: z.int().min(1),
      }),
    )
    .max(10),
  /** Spec 05 stored an integer; spec 03 records the effective "<workspace>.<role>" version. */
  policyVersion: z.union([z.int().min(1), z.string().regex(/^\d+\.\d+$/)]).nullable(),
  dropped: z.strictObject({
    UNKNOWN_ID: count,
    QUOTE_NOT_FOUND: count,
    NO_SOURCE: count,
    BLOCKED: count,
    TOO_LONG: count,
    DUPLICATE: count,
  }),
  mixOff: z.boolean(),
});
export type PlanGeneration = z.infer<typeof PlanGeneration>;

/* ------------------------------------------------------------------------- plan views (API) */

export const PlanItemView = z.strictObject({
  id: z.uuid(),
  position: z.int().min(0),
  origin: PlanItemOrigin,
  kind: PlanQuestionKind,
  question: z.string().min(1),
  why: z.string(),
  keyPoints: z.array(KeyPoint).max(4),
  targetType: PlanTargetType,
  targetId: z.uuid(),
  sources: z.array(SourceRef).min(1),
  priority: z.int().min(1).max(3),
  pinned: z.boolean(),
  editedBy: z.uuid().nullable(),
  editedAt: z.iso.datetime().nullable(),
  createdAt: z.iso.datetime(),
});
export type PlanItemView = z.infer<typeof PlanItemView>;

export const PlanView = z.strictObject({
  id: z.uuid(),
  interviewId: z.uuid().nullable(),
  applicationId: z.uuid(),
  revision: Revision,
  questionCount: QuestionCount,
  mixTechnicalPct: MixTechnicalPct,
  profileId: z.uuid().nullable(),
  coverage: z.array(CoverageEntry),
  claims: z.array(PlanClaim),
  gaps: z.array(PlanGap),
  carryOver: z.array(CarryOverItem),
  generation: PlanGeneration.nullable(),
  generatedAt: z.iso.datetime().nullable(),
});
export type PlanView = z.infer<typeof PlanView>;

/* -------------------------------------------------------------------- plan requests (bodies) */

/** "Generate plan", "Generate more" (adds `add`, default 3, D4) and "Regenerate plan". */
export const GeneratePlan = z
  .strictObject({
    mode: PlanMode,
    questionCount: QuestionCount.optional(),
    mixTechnicalPct: MixTechnicalPct.optional(),
    add: z.int().min(1).max(GENERATE_MORE_MAX).optional(),
  })
  .refine((v) => v.add === undefined || v.mode === "more", {
    message: "Only “Generate more” takes a number to add",
    path: ["add"],
  });
export type GeneratePlan = z.infer<typeof GeneratePlan>;

export const AddPlanTemplates = z.strictObject({ revision: Revision });
export type AddPlanTemplates = z.infer<typeof AddPlanTemplates>;

export const EditPlanItem = z
  .strictObject({
    revision: Revision,
    question: QuestionText.optional(),
    why: WhyText.optional(),
    keyPoints: KeyPointList.optional(),
    pinned: z.boolean().optional(),
    kind: PlanQuestionKind.optional(),
  })
  .refine((v) => Object.keys(v).some((k) => k !== "revision"), "Nothing to update");
export type EditPlanItem = z.infer<typeof EditPlanItem>;

export const AddPlanItem = z.strictObject({
  revision: Revision,
  question: QuestionText,
  kind: PlanQuestionKind,
  targetType: PlanTargetType,
  targetId: z.uuid(),
  keyPoints: KeyPointList.optional(),
});
export type AddPlanItem = z.infer<typeof AddPlanItem>;

export const DeletePlanItemQuery = z.strictObject({
  revision: z.coerce.number().int().min(1),
});
export type DeletePlanItemQuery = z.infer<typeof DeletePlanItemQuery>;

/** Exactly the live item IDs, in the new order (checked in the service). */
export const ReorderPlan = z.strictObject({
  revision: Revision,
  itemIds: z
    .array(z.uuid())
    .min(1)
    .max(PLAN_QUESTION_LIMIT)
    .refine((ids) => new Set(ids).size === ids.length, "Each question can appear only once"),
});
export type ReorderPlan = z.infer<typeof ReorderPlan>;
