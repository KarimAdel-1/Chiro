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
] as const;
export type Permission = (typeof PERMISSIONS_LIST)[number];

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
  ],
  recruiter: ["workspace.read", "members.read", ...PIPELINE],
  // Spec 04 D3: limited further to assigned roles by the services (visibleRoleIds).
  hiring_manager: [
    "workspace.read",
    "members.read",
    "roles.read",
    "candidates.read",
    "pipeline.move",
  ],
  // Spec 04 D2: no role/candidate access in Phase 1; Phase 2 adds assigned interviews.
  interviewer: ["workspace.read"],
};

/**
 * Roles whose role/candidate access is limited to the job roles they're assigned to
 * (spec 04 D3). Enforced in the services, on top of the permission check.
 */
export function isLimitedToAssignedRoles(role: Role): boolean {
  return role === "hiring_manager";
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
