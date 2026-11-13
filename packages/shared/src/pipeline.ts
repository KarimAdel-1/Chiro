/**
 * Pipeline stages (spec 04, Req 10 and decision D1). Stages are configurable per workspace;
 * this is the default set new workspaces get. Stage changes are always made by a person.
 */

export const STAGE_KINDS = ["active", "hired", "closed"] as const;
export type StageKind = (typeof STAGE_KINDS)[number];

export type StageDefinition = { key: string; label: string; kind: StageKind };

export const DEFAULT_STAGES: readonly StageDefinition[] = [
  { key: "applied", label: "Applied", kind: "active" },
  { key: "screening", label: "Screening", kind: "active" },
  { key: "interview", label: "Interview", kind: "active" },
  { key: "assessment", label: "Assessment", kind: "active" },
  { key: "offer", label: "Offer", kind: "active" },
  { key: "hired", label: "Hired", kind: "hired" },
  { key: "not_selected", label: "Not selected", kind: "closed" },
  { key: "withdrawn", label: "Withdrawn", kind: "closed" },
];

export const JOB_ROLE_STATUSES = ["draft", "open", "paused"] as const;
export type JobRoleStatus = (typeof JOB_ROLE_STATUSES)[number];

export const REQUIREMENT_PRIORITIES = ["must", "nice"] as const;
export type RequirementPriority = (typeof REQUIREMENT_PRIORITIES)[number];

/** Rubric anchor levels (spec.md §7). "Not assessed" is a rating outcome, not an anchor. */
export const ANCHOR_LEVELS = ["below", "partially_meets", "meets", "exceeds"] as const;
export type AnchorLevel = (typeof ANCHOR_LEVELS)[number];

export const ANCHOR_LABELS: Record<AnchorLevel, string> = {
  below: "Below",
  partially_meets: "Partially meets",
  meets: "Meets",
  exceeds: "Exceeds",
};
