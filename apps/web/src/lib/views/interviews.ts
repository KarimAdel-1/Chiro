import type { AnchorLevel, RequirementPriority } from "@ii/shared";
import type {
  CoverageEntry,
  InterviewStatus,
  PlanItemView,
  PlanQuestionKind,
  PlanView,
  PrepStatusView,
} from "@ii/validation";

/**
 * View types for interviews and prep plans (spec 05 design "API"). Plain serialisable objects
 * with ISO dates, safe to pass from server components to client components. Plan content
 * (coverage, claims, gaps, questions, key points, carry-over) only ever appears in
 * `PlanPayloadView` and `CvAnalysisView`, which the services build after the D3 check.
 */

export type InterviewerView = { userId: string; name: string };

export type InterviewView = {
  id: string;
  applicationId: string;
  candidateId: string;
  roleId: string;
  rubricVersionId: string;
  roundType: string;
  roundLabel: string;
  /** ISO UTC; formatted in the viewer's locale (Req 10.6). */
  scheduledAt: string;
  plannedDurationMin: number;
  status: InterviewStatus;
  note: string | null;
  /** Empty means "No interviewer assigned" (Req 2.9). */
  interviewers: InterviewerView[];
  /** Null when the viewer can't read the plan (hiring managers, D3). */
  prepStatus: PrepStatusView | null;
  createdAt: string;
  updatedAt: string;
};

export type InterviewListView = { items: InterviewView[]; nextCursor: string | null };

/** What source chips open without the Candidates or Roles API (Req 15.1, D9). */
export type InterviewContextView = {
  candidateName: string;
  roleTitle: string;
  rubricVersion: number;
  requirements: { id: string; text: string; priority: RequirementPriority }[];
  competencies: {
    id: string;
    name: string;
    description: string;
    anchors: Record<AnchorLevel, string>;
  }[];
};

export type InterviewDetailView = {
  interview: InterviewView;
  planVisible: boolean;
  context: InterviewContextView;
};

/** A carry-over item with the earlier question's current text (Req 4.9). */
export type CarryOverView = {
  planItemId: string;
  fromInterviewId: string;
  question: string;
  kind: PlanQuestionKind;
};

export type PlanPayloadView =
  | {
      planVisible: true;
      plan: PlanView;
      items: PlanItemView[];
      carryOver: CarryOverView[];
      prepStatus: PrepStatusView;
    }
  | { planVisible: false };

/** `GET …/interviews/[id]/cv` (Req 15.2): text and spans only, no storage key or file URL. */
export type InterviewCvView = {
  text: string;
  facts: { id: string; charStart: number; charEnd: number }[];
  profileVersion: number;
};

/** `GET …/applications/[id]/cv-analysis` (Req 11). No score, percentage or ranking. */
export type CvAnalysisView =
  | {
      visible: true;
      coverage: CoverageEntry[];
      generatedAt: string | null;
      prepStatus: PrepStatusView;
    }
  | { visible: false };
