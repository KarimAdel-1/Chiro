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
  /** Through the interview (D9): interviewers get no Candidates or Roles access. */
  candidateName: string;
  roleId: string;
  roleTitle: string;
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
      /** The role's requirements, in the role's order, so the panel can name each one. */
      requirements: { id: string; text: string; priority: RequirementPriority }[];
      coverage: CoverageEntry[];
      /** Who wrote the coverage: an AI run, or the demo seed (never labelled AI). */
      origin: "ai" | "seed" | null;
      generatedAt: string | null;
      prepStatus: PrepStatusView;
    }
  | { visible: false };

/* ------------------------------------------------------------------ scheduling (dialog) */

export type ScheduleOptionsView = {
  roundTypes: { key: string; label: string; defaultDurationMin: number }[];
  /** Members who can be assigned (owners, recruiters, interviewers; D2). */
  interviewers: { userId: string; name: string; role: "owner" | "recruiter" | "interviewer" }[];
};

export type SchedulableApplicationView = { id: string; candidateName: string; roleTitle: string };

/* --------------------------------------------------------------------- the board (A7) */

/** What the Interviews board shows per row. Spec 06 adds "In progress" / "Syncing" labels. */
export type BoardStatus = "scheduled" | "live" | "awaiting_review" | "completed" | "failed";

/**
 * The one mapping from `interviews.status` to the board (design table, Req 10.2). Exhaustive:
 * a new status fails the build here. `cancelled` is hidden from the board (`null`).
 */
export function toBoardStatus(
  status: InterviewStatus,
  opts: { reportApproved: boolean },
): BoardStatus | null {
  switch (status) {
    case "scheduled":
      return "scheduled";
    case "in_progress":
    case "syncing":
      return "live";
    case "completed":
      return opts.reportApproved ? "completed" : "awaiting_review";
    case "failed":
      return "failed";
    case "cancelled":
      return null;
    default: {
      const never: never = status;
      return never;
    }
  }
}

/** The board's tabs and which statuses each shows (Req 10.2). */
export const BOARD_TABS = [
  { id: "upcoming", label: "Upcoming", statuses: ["scheduled", "live"] },
  { id: "review", label: "Awaiting review", statuses: ["awaiting_review", "failed"] },
  { id: "done", label: "Completed", statuses: ["completed"] },
] as const satisfies readonly { id: string; label: string; statuses: readonly BoardStatus[] }[];

/** One board row (moved here from the demo data, spec 05 design "Shared contracts"). */
export type Interview = {
  id: string;
  candidateId: string;
  candidateName: string;
  roleId: string;
  roleTitle: string;
  /** The round's label, e.g. "Technical". */
  kind: string;
  /** Empty means "No interviewer assigned" (Req 2.9). */
  interviewers: string[];
  /** ISO UTC; shown in the viewer's locale and time zone (Req 10.6). */
  scheduledAt: string;
  durationMin: number;
  /** Unset until spec 06 records a capture mode (D1). */
  mode?: "Video call" | "In person";
  status: BoardStatus;
  /** Null when the viewer can't read the plan (hiring managers, D3). */
  prepStatus: PrepStatusView | null;
  /** Spec 06 and spec 03 fill these; the board renders them only when present. */
  coverage?: number;
  reviewHref?: string;
  /** Spec 06: "In progress" or "Syncing" while `live`. */
  liveLabel?: "In progress" | "Syncing";
  /** Spec 06: why the session failed, in plain words, when `failed`. */
  failedReason?: string;
  /** The failure code behind `failedReason`, so the board can show it in the viewer's language. */
  failureCode?: string | null;
};

/** Spec 06: the latest session's state, from the page load or the dashboard socket. */
export type SessionState = {
  status: InterviewStatus;
  failureCode?: string | null;
  /** Spec 03: the interview's report is approved (Awaiting review → Completed). */
  reportApproved?: boolean;
};

const FAILURES: Record<string, string> = {
  UPLOAD_FAILED: "The recording didn't upload. The desktop app retries it.",
  UPLOAD_ABANDONED: "The desktop app didn't finish syncing within 7 days.",
  CHECKSUM_MISMATCH: "The recording arrived damaged.",
};

export function failureMessage(code: string | null | undefined): string {
  return (code && FAILURES[code]) ?? "The session didn't finish.";
}

/**
 * Applies a session's state to a board row (spec 06 Req 26.1) through `toBoardStatus`; null when
 * the row leaves the board (cancelled).
 */
export function withSessionState(row: Interview, s: SessionState): Interview | null {
  const status = toBoardStatus(s.status, { reportApproved: s.reportApproved ?? false });
  if (!status) return null;
  return {
    ...row,
    status,
    liveLabel:
      s.status === "in_progress" ? "In progress" : s.status === "syncing" ? "Syncing" : undefined,
    failedReason: s.status === "failed" ? failureMessage(s.failureCode) : undefined,
    failureCode: s.status === "failed" ? (s.failureCode ?? null) : undefined,
  };
}

/** Board rows from interview views; cancelled interviews are left out. */
export function toBoardInterviews(
  views: readonly InterviewView[],
  sessions: ReadonlyMap<
    string,
    { failureCode: string | null; reportApproved?: boolean }
  > = new Map(),
): Interview[] {
  return views.flatMap((v) => {
    const status = toBoardStatus(v.status, { reportApproved: false });
    if (!status) return [];
    const row = withSessionState(
      {
        id: v.id,
        candidateId: v.candidateId,
        candidateName: v.candidateName,
        roleId: v.roleId,
        roleTitle: v.roleTitle,
        kind: v.roundLabel,
        interviewers: v.interviewers.map((i) => i.name),
        scheduledAt: v.scheduledAt,
        durationMin: v.plannedDurationMin,
        status,
        prepStatus: v.prepStatus,
      },
      {
        status: v.status,
        failureCode: sessions.get(v.id)?.failureCode,
        reportApproved: sessions.get(v.id)?.reportApproved,
      },
    );
    return row ? [row] : [];
  });
}
