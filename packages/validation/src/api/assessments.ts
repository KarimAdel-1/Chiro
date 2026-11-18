import { POLICY_RESULTS, RATING_LEVELS } from "@ii/shared";
import { z } from "zod";
import { ProfileFactId } from "./candidates";

/**
 * Spec 03: hiring policy, the post-interview assessment and its review. Every output is a draft
 * until a person confirms it (FR-1602). No schema here has a score, rank, recommendation or hire
 * field: the only judgement is the rubric `level` and the answer `verdict` (task 1.4 test).
 */

/* ---------------------------------------------------------------------------------- enums */

export const ASSESSMENT_STATUSES = [
  "queued",
  "running",
  "needs_review",
  "approved",
  "failed",
  "superseded",
] as const;
export const AssessmentStatus = z.enum(ASSESSMENT_STATUSES);
export type AssessmentStatus = z.infer<typeof AssessmentStatus>;

export const ANSWER_VERDICTS = [
  "correct",
  "partially_correct",
  "incorrect",
  "unclear",
  "not_applicable",
] as const;
export const AnswerVerdict = z.enum(ANSWER_VERDICTS);
export type AnswerVerdict = z.infer<typeof AnswerVerdict>;

export const CV_CHECK_RESULTS = ["supported", "contradicted", "not_discussed"] as const;
export const CvCheckResult = z.enum(CV_CHECK_RESULTS);
export type CvCheckResult = z.infer<typeof CvCheckResult>;

export const CONFIDENCE_LEVELS = ["low", "medium", "high"] as const;
export const Confidence = z.enum(CONFIDENCE_LEVELS);
export type Confidence = z.infer<typeof Confidence>;

/** Where the evaluator's key points came from (D3). */
export const KEY_POINT_SOURCES = ["bank", "plan", "suggestion", "rubric"] as const;
export const KeyPointSource = z.enum(KEY_POINT_SOURCES);
export type KeyPointSource = z.infer<typeof KeyPointSource>;

/** CEFR levels for required languages (D10). */
export const CEFR_LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"] as const;
export const CefrLevel = z.enum(CEFR_LEVELS);
export type CefrLevel = z.infer<typeof CefrLevel>;

export const RatingLevel = z.enum(RATING_LEVELS);
export const PolicyResult = z.enum(POLICY_RESULTS);

export const RATING_TARGETS = ["competency", "language"] as const;
export const POLICY_CRITERIA = ["must_have", "knock_out"] as const;
export const REPORT_STATUSES = ["draft", "needs_review", "approved"] as const;
export const ReportStatus = z.enum(REPORT_STATUSES);
export type ReportStatus = z.infer<typeof ReportStatus>;

/* --------------------------------------------------------------------------------- policy */

export const POLICY_LIMITS = {
  knockOuts: 10,
  languages: 5,
  rules: 20,
  criterionChars: 300,
  weightMin: 1,
  weightMax: 10,
} as const;

const criterionText = z.string().trim().min(3).max(POLICY_LIMITS.criterionChars);

export const PolicyKnockOut = z.strictObject({ id: z.uuid(), text: criterionText });
export type PolicyKnockOut = z.infer<typeof PolicyKnockOut>;
export const PolicyRule = z.strictObject({ id: z.uuid(), text: criterionText });
export type PolicyRule = z.infer<typeof PolicyRule>;
export const PolicyLanguage = z.strictObject({
  id: z.uuid(),
  language: z.string().trim().min(2).max(40),
  level: CefrLevel,
});
export type PolicyLanguage = z.infer<typeof PolicyLanguage>;

const uniqueIds = <T extends { id: string }>(xs: T[]) =>
  new Set(xs.map((x) => x.id)).size === xs.length;

/** Coverage threshold in steps of 5 %, from 10 % to 100 % (default 60 %, Req 1.1). */
export const CoverageThreshold = z
  .number()
  .min(0.1)
  .max(1)
  .refine((v) => Math.abs(v * 20 - Math.round(v * 20)) < 1e-9, "Use steps of 5 %");

export const WorkspacePolicyInput = z.strictObject({
  coverageThreshold: CoverageThreshold,
  knockOuts: z.array(PolicyKnockOut).max(POLICY_LIMITS.knockOuts).refine(uniqueIds),
  languages: z.array(PolicyLanguage).max(POLICY_LIMITS.languages).refine(uniqueIds),
  rules: z.array(PolicyRule).max(POLICY_LIMITS.rules).refine(uniqueIds),
  /** Owner only (D6). */
  recruitersCanEdit: z.boolean(),
  /** The version the editor started from; a newer one gives `CONFLICT`. 0 = none yet. */
  baseVersion: z.int().min(0),
});
export type WorkspacePolicyInput = z.infer<typeof WorkspacePolicyInput>;

export const RolePolicyInput = z.strictObject({
  /** Per competency of the role's current rubric; missing → the competency's default weight. */
  weights: z.record(z.uuid(), z.int().min(POLICY_LIMITS.weightMin).max(POLICY_LIMITS.weightMax)),
  /** `null` → the role's `must` requirements (D5). */
  mustHaves: z.array(z.uuid()).max(40).nullable(),
  knockOuts: z.array(PolicyKnockOut).max(POLICY_LIMITS.knockOuts).refine(uniqueIds),
  languages: z.array(PolicyLanguage).max(POLICY_LIMITS.languages).refine(uniqueIds),
  rules: z.array(PolicyRule).max(POLICY_LIMITS.rules).refine(uniqueIds),
  baseVersion: z.int().min(0),
});
export type RolePolicyInput = z.infer<typeof RolePolicyInput>;

/** The policy in force for one role: the role policy over the workspace policy (D5). */
export type EffectivePolicy = {
  workspacePolicyId: string | null;
  rolePolicyId: string | null;
  /** "<workspace version>.<role version>", 0 when a level has no policy yet. */
  version: string;
  coverageThreshold: number;
  weights: Record<string, number>;
  mustHaves: string[];
  knockOuts: PolicyKnockOut[];
  languages: PolicyLanguage[];
  rules: PolicyRule[];
  recruitersCanEdit: boolean;
};

/* ------------------------------------------------------------------------------- evidence */

/** A transcript quote, located by code in the named segments (Req 13.1). */
export const TranscriptEvidence = z.strictObject({
  kind: z.literal("transcript"),
  segmentIds: z.array(z.uuid()).min(1).max(10),
  quote: z.string().min(1).max(400),
  atMs: z.int().min(0),
});
/** A CV fact quote, located by code in the CV text. */
export const CvEvidence = z.strictObject({
  kind: z.literal("cv"),
  factId: ProfileFactId,
  quote: z.string().min(1).max(400),
});
export const Evidence = z.discriminatedUnion("kind", [TranscriptEvidence, CvEvidence]);
export type Evidence = z.infer<typeof Evidence>;

export const RatingEvidence = z.strictObject({
  evidence: Evidence,
  /** Supports the level (true) or contradicts it (false), FR-602. */
  supports: z.boolean(),
});
export type RatingEvidence = z.infer<typeof RatingEvidence>;

/* --------------------------------------------------------------------------------- report */

export const ReportItem = z.strictObject({
  text: z.string().trim().min(1).max(400),
  evidence: z.array(Evidence).max(5),
});
export type ReportItem = z.infer<typeof ReportItem>;

/** The parts of the report a person can edit (the rest is assembled from the stored rows). */
export const ReportSections = z.strictObject({
  summary: z.string().trim().max(1_500),
  strengths: z.array(ReportItem).max(8),
  concerns: z.array(ReportItem).max(8),
  jobFit: z.array(ReportItem).max(12),
  openQuestions: z.array(ReportItem).max(8),
  /** What the interview covered (D17: written by the report writer; older reports have none). */
  overview: z.string().trim().max(800).optional(),
  /** The final verdict: the level the evidence supports and what to strengthen (D17). */
  verdict: z.string().trim().max(800).optional(),
});
export type ReportSections = z.infer<typeof ReportSections>;

export const CriticIssue = z.strictObject({
  section: z.enum([
    "overview",
    "summary",
    "strengths",
    "concerns",
    "jobFit",
    "openQuestions",
    "verdict",
  ]),
  index: z.int().min(0).max(20),
  code: z.enum(["UNSUPPORTED", "QUOTE_MISMATCH", "POLICY", "BIASED_WORDING"]),
  detail: z.string().max(300),
});
export type CriticIssue = z.infer<typeof CriticIssue>;

/* ------------------------------------------------------------------------ review requests */

export const StartAssessment = z.strictObject({
  /** Required when a person already confirmed or overrode something (D1). */
  discardReview: z.boolean().optional(),
});

export const OverrideVerdict = z.strictObject({
  /** `null` goes back to the AI verdict. */
  verdict: AnswerVerdict.nullable(),
  note: z.string().trim().max(500).optional(),
});

export const ConfirmRating = z.strictObject({
  level: RatingLevel,
  /** Required (by the service) when the level differs from the proposal, FR-604. */
  reason: z.string().trim().min(3).max(500).optional(),
});

export const ConfirmPolicyCheck = z.strictObject({ result: PolicyResult.nullable() });

export const EditReport = z.strictObject({ sections: ReportSections, revision: z.int().min(1) });
export const ApproveReport = z.strictObject({ revision: z.int().min(1) });

export const ComparisonRequest = z.strictObject({
  applicationIds: z
    .array(z.uuid())
    .min(2)
    .max(5)
    .refine((xs) => new Set(xs).size === xs.length, "Pick different candidates"),
});

export const QuestionBankAnswerInput = z.strictObject({
  kbDocumentId: z.uuid(),
  chunkRef: z.string().min(1).max(120),
  keyPoints: z.array(z.string().trim().min(1).max(160)).min(1).max(6),
});

/** One question of the workspace question bank and its expected key points (task 3.3). */
export const QuestionBankQuestionInput = z.strictObject({
  text: z.string().trim().min(5).max(600),
  keyPoints: z.array(z.string().trim().min(1).max(160)).max(6),
});
export type QuestionBankQuestionInput = z.infer<typeof QuestionBankQuestionInput>;
