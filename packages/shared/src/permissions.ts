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
] as const;
export type Permission = (typeof PERMISSIONS_LIST)[number];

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
  ],
  recruiter: ["workspace.read", "members.read"],
  hiring_manager: ["workspace.read", "members.read"],
  interviewer: ["workspace.read"],
};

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
