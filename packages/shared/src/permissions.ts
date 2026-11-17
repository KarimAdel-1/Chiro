/**
 * Single source of truth for role-based permissions (Requirement 7.1).
 * Access is denied unless a permission is listed here for the role.
 */

export const ROLES = ["owner", "recruiter", "hiring_manager", "interviewer"] as const;
export type Role = (typeof ROLES)[number];

export const PERMISSIONS_LIST = [
  "workspace.read",
  "workspace.update",
  "members.read",
  "members.invite",
  "members.update_role",
  "members.remove",
  "invitations.revoke",
  "audit.read",
  // Phase 1 (spec 04, Req 1)
  "roles.read",
  "roles.manage",
  "candidates.read",
  "candidates.manage",
  "pipeline.move",
  // Phase 2 (spec 05, Req 1): interviews and their prep plans
  "interviews.read",
  "interviews.manage",
  "plans.edit",
  // Phase 3 (spec 06): live sessions, recordings, capture settings and practice
  "sessions.run",
  "sessions.read",
  "recordings.play",
  "capture_settings.manage",
  "practice.run",
] as const;
export type Permission = (typeof PERMISSIONS_LIST)[number];

/** Spec 05 Req 1.2: schedule, edit, cancel and delete interviews; edit and generate plans. */
const INTERVIEWS: readonly Permission[] = ["interviews.read", "interviews.manage", "plans.edit"];

/**
 * Spec 06: running a live session (the service also requires assignment, D2), reading sessions,
 * playing recordings and practice. Hiring managers read status and the session record only (D15).
 */
const SESSIONS: readonly Permission[] = [
  "sessions.run",
  "sessions.read",
  "recordings.play",
  "practice.run",
];

const PIPELINE: readonly Permission[] = [
  "roles.read",
  "roles.manage",
  "candidates.read",
  "candidates.manage",
  "pipeline.move",
];

const PERMISSIONS: Readonly<Record<Role, readonly Permission[]>> = {
  owner: [
    "workspace.read",
    "workspace.update",
    "members.read",
    "members.invite",
    "members.update_role",
    "members.remove",
    "invitations.revoke",
    "audit.read",
    ...PIPELINE,
    ...INTERVIEWS,
    ...SESSIONS,
    "capture_settings.manage",
  ],
  recruiter: ["workspace.read", "members.read", ...PIPELINE, ...INTERVIEWS, ...SESSIONS],
  // Spec 04 D3: limited further to assigned roles by the services (visibleRoleIds).
  // Spec 05 D2/D3: reads interviews on those roles (schedule only), never plan content.
  hiring_manager: [
    "workspace.read",
    "members.read",
    "roles.read",
    "candidates.read",
    "pipeline.move",
    "interviews.read",
    "sessions.read",
    "practice.run",
  ],
  // Spec 04 D2: no role/candidate access. Spec 05 D2/D9: only the interviews they're assigned to.
  interviewer: ["workspace.read", "interviews.read", "plans.edit", ...SESSIONS],
};

/**
 * Roles whose role/candidate access is limited to the job roles they're assigned to
 * (spec 04 D3). Enforced in the services, on top of the permission check.
 */
export function isLimitedToAssignedRoles(role: Role): boolean {
  return role === "hiring_manager";
}

/**
 * Roles whose interview and plan access is limited to the interviews they're assigned to
 * (spec 05 D2, Req 1.6). Enforced in the services, next to `isLimitedToAssignedRoles`.
 */
export function isLimitedToAssignedInterviews(role: Role): boolean {
  return role === "interviewer";
}

export function can(role: Role, permission: Permission): boolean {
  return PERMISSIONS[role]?.includes(permission) ?? false;
}

export function permissionsFor(role: Role): readonly Permission[] {
  return PERMISSIONS[role] ?? [];
}

export function isRole(value: unknown): value is Role {
  return typeof value === "string" && (ROLES as readonly string[]).includes(value);
}

/** Human-readable role names for the UI and emails. */
export const ROLE_LABELS: Record<Role, string> = {
  owner: "Owner",
  recruiter: "Recruiter",
  hiring_manager: "Hiring manager",
  interviewer: "Interviewer",
};

export const ROLE_DESCRIPTIONS: Record<Role, string> = {
  owner: "Full access, including members, settings and the audit log.",
  recruiter: "Manages candidates, roles and interviews.",
  hiring_manager: "Reviews candidates and reports for their roles.",
  interviewer: "Runs interviews and writes assessments.",
};
