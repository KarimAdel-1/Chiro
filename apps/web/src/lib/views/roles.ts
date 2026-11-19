import type {
  AnchorLevel,
  InterviewLanguage,
  JobRoleStatus,
  RequirementPriority,
  StageKind,
} from "@ii/shared";

/**
 * View types for the Roles screens and API (spec 04 design, "Screens"). Plain serialisable
 * objects with ISO dates, safe to pass from server components to client components.
 */

/** Role status as the screens name it (the "open" status reads "Active", as in the designs). */
export const STATUS_LABEL: Record<JobRoleStatus, string> = {
  draft: "Draft",
  open: "Active",
  paused: "Paused",
};

export type StageView = {
  id: string;
  key: string;
  label: string;
  kind: StageKind;
  position: number;
};

export type PersonView = { userId: string; name: string };

export type RoleCardView = {
  id: string;
  title: string;
  team: string | null;
  seniority: string | null;
  employmentType: string | null;
  locationType: string | null;
  salaryRange: string | null;
  status: JobRoleStatus;
  /** ADR-029: interviews and AI text in this language. */
  interviewLanguage: InterviewLanguage;
  createdAt: string;
  counts: { applicants: number; interviewing: number; hired: number };
  /** Competencies of the latest rubric version (name and default weight). */
  competencies: { name: string; weight: number }[];
  requirements: { id: string; text: string; priority: RequirementPriority }[];
  hiringManagers: PersonView[];
};

export type RequirementView = { id: string; text: string; priority: RequirementPriority };

export type RoleDetailView = RoleCardView & {
  description: string;
  updatedAt: string;
};

/** Where a competency came from (AI drafts cite these; spec 04 Req 5.3). */
export type CompetencySourceView =
  | { kind: "requirement"; requirementId: string; text: string }
  | { kind: "job_description"; charStart: number; charEnd: number; text: string };

export type CompetencyView = {
  id: string;
  name: string;
  description: string;
  indicators: string[];
  anchors: Record<AnchorLevel, string>;
  defaultWeight: number;
  sources: CompetencySourceView[];
};

/** The latest "Draft with AI" run for a role, while it matters (running, or failed recently). */
export type AiDraftView = {
  runId: string;
  status: "queued" | "running" | "awaiting_human" | "succeeded" | "failed" | "cancelled";
  errorCode: string | null;
  createdAt: string;
};

export type RubricVersionView = {
  id: string;
  version: number;
  status: "draft" | "published";
  origin: "manual" | "ai" | "copy";
  locked: boolean;
  createdAt: string;
  createdBy: string;
  publishedAt: string | null;
};

export type RubricView = {
  /** Latest version with its competencies, or null when the role has no rubric yet. */
  latest: (RubricVersionView & { competencies: CompetencyView[] }) | null;
  versions: RubricVersionView[];
  aiDraft: AiDraftView | null;
};
