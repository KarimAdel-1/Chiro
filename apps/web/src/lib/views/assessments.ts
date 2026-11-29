import type { PolicyResult, RatingLevel } from "@ii/shared";
import type {
  AnswerVerdict,
  CriticIssue,
  CvCheckResult,
  Evidence,
  RatingEvidence,
  ReportSections,
} from "@ii/validation";

/**
 * What the review screens get (spec 03 design "Web"). `mode: "review"` (assigned interviewers,
 * recruiters, owners, the person who practised) includes the AI drafts and the draft score;
 * `mode: "read"` (hiring managers) only approved, confirmed values (D7).
 */

export type AssessmentState =
  "none" | "queued" | "running" | "failed" | "needs_review" | "approved";

export type ScoreView = {
  score: number | null;
  coverage: number;
  coverageThreshold: number;
  breakdown: {
    id: string;
    label: string;
    level: RatingLevel | null;
    points: number | null;
    weight: number;
  }[];
  knockOutFlags: { id: string; label: string }[];
  formulaVersion: string;
  policyVersion: string;
  computedAt: string;
};

export type AnswerView = {
  id: string;
  question: string;
  quote: string;
  atMs: number;
  answerSegmentIds: string[];
  keyPoints: string[];
  keyPointSource: "bank" | "plan" | "suggestion" | "rubric";
  /** The AI's draft (review mode only). */
  ai: { verdict: AnswerVerdict; right: string; missing: string; confidence: string } | null;
  /** What counts: the person's verdict if they gave one, else the AI's. */
  verdict: AnswerVerdict;
  human: { verdict: AnswerVerdict; note: string | null; by: string | null; at: string } | null;
  failed: boolean;
  /** ADR-033: how much the interviewer helped, and what they supplied (null before v2). */
  guidance: "none" | "light" | "substantial" | null;
  interviewerSupplied: string;
};

export type CvCheckView = {
  id: string;
  factId: string;
  cvQuote: string;
  result: CvCheckResult;
  transcriptQuote: string | null;
  atMs: number | null;
  transcriptSegmentIds: string[];
  note: string;
};

export type RatingView = {
  id: string;
  label: string;
  target: "competency" | "language";
  weight: number;
  /** AI-proposed level (review mode only). */
  proposed: RatingLevel | null;
  anchorLevel: string | null;
  /** The rubric anchor text of the matched level. */
  anchorText: string | null;
  rationale: string;
  evidence: RatingEvidence[];
  limitations: string[];
  failed: boolean;
  confirmed: RatingLevel | null;
  changeReason: string | null;
  confirmedBy: string | null;
  opened: boolean;
};

export type PolicyCheckView = {
  id: string;
  criterion: "must_have" | "knock_out";
  label: string;
  ai: PolicyResult | null;
  result: PolicyResult;
  human: PolicyResult | null;
  evidence: Evidence[];
  failed: boolean;
};

export type ClarifyView = { text: string; atMs: number | null; segmentIds: string[] };

export type ReportView = {
  id: string;
  version: number;
  status: "draft" | "needs_review" | "approved";
  revision: number;
  sections: ReportSections;
  /** The AI's text, to label what is still AI-written (review mode only). */
  aiSections: ReportSections | null;
  critic: { pass: boolean; issues: CriticIssue[] } | null;
  blocked: number;
  editedBy: string | null;
  approvedBy: string | null;
  approvedAt: string | null;
};

export type AssessmentView = {
  id: string;
  sessionId: string;
  interviewId: string | null;
  applicationId: string | null;
  practice: boolean;
  status: "needs_review" | "approved" | "superseded";
  mode: "review" | "read";
  createdAt: string;
  policyVersion: string;
  limitations: string[];
  counts: Record<string, number>;
  answers: AnswerView[];
  cvChecks: CvCheckView[];
  ratings: RatingView[];
  policyChecks: PolicyCheckView[];
  clarify: ClarifyView[];
  scores: { draft: ScoreView | null; confirmed: ScoreView | null };
  report: ReportView | null;
  reportVersions: { version: number; status: string; approvedAt: string | null }[];
  consent: {
    outcome: string;
    consentMode: string;
    noticeVersion: number | null;
    recordedAt: string;
  } | null;
};

export type AssessmentPayload = {
  state: AssessmentState;
  errorCode: string | null;
  canStart: boolean;
  assessment: AssessmentView | null;
};
