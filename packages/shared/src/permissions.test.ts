import { describe, expect, it } from "vitest";
import {
  can,
  isLimitedToAssignedInterviews,
  isLimitedToAssignedRoles,
  isRole,
  permissionsFor,
  PERMISSIONS_LIST,
  ROLES,
} from "./permissions";

describe("permissions", () => {
  it("matches the reviewed permission matrix", () => {
    // Changing this snapshot is a deliberate security decision: review it.
    const matrix = Object.fromEntries(ROLES.map((r) => [r, [...permissionsFor(r)].sort()]));
    expect(matrix).toMatchInlineSnapshot(`
      {
        "hiring_manager": [
          "candidates.read",
          "interviews.read",
          "members.read",
          "pipeline.move",
          "roles.read",
          "workspace.read",
        ],
        "interviewer": [
          "interviews.read",
          "plans.edit",
          "workspace.read",
        ],
        "owner": [
          "audit.read",
          "candidates.manage",
          "candidates.read",
          "interviews.manage",
          "interviews.read",
          "invitations.revoke",
          "members.invite",
          "members.read",
          "members.remove",
          "members.update_role",
          "pipeline.move",
          "plans.edit",
          "roles.manage",
          "roles.read",
          "workspace.read",
          "workspace.update",
        ],
        "recruiter": [
          "candidates.manage",
          "candidates.read",
          "interviews.manage",
          "interviews.read",
          "members.read",
          "pipeline.move",
          "plans.edit",
          "roles.manage",
          "roles.read",
          "workspace.read",
        ],
      }
    `);
  });

  it("gives interviewers no role or candidate access in Phase 1 (spec 04 D2)", () => {
    for (const p of [
      "roles.read",
      "roles.manage",
      "candidates.read",
      "candidates.manage",
      "pipeline.move",
    ] as const) {
      expect(can("interviewer", p)).toBe(false);
    }
  });

  it("lets hiring managers read and move, not manage (spec 04 D3)", () => {
    expect(can("hiring_manager", "candidates.read")).toBe(true);
    expect(can("hiring_manager", "pipeline.move")).toBe(true);
    expect(can("hiring_manager", "roles.manage")).toBe(false);
    expect(can("hiring_manager", "candidates.manage")).toBe(false);
    expect(isLimitedToAssignedRoles("hiring_manager")).toBe(true);
    expect(isLimitedToAssignedRoles("recruiter")).toBe(false);
  });

  it("maps the interview permissions per spec 05 Req 1.2", () => {
    for (const role of ["owner", "recruiter"] as const) {
      expect(can(role, "interviews.read")).toBe(true);
      expect(can(role, "interviews.manage")).toBe(true);
      expect(can(role, "plans.edit")).toBe(true);
    }
    expect(can("interviewer", "interviews.read")).toBe(true);
    expect(can("interviewer", "plans.edit")).toBe(true);
    expect(can("interviewer", "interviews.manage")).toBe(false);
    expect(can("hiring_manager", "interviews.read")).toBe(true);
    expect(can("hiring_manager", "interviews.manage")).toBe(false);
  });

  it("gives hiring managers no plans.edit (spec 05 D2, D3)", () => {
    expect(can("hiring_manager", "plans.edit")).toBe(false);
  });

  it("limits interviewers to their assigned interviews, and only them (spec 05 Req 1.6)", () => {
    expect(isLimitedToAssignedInterviews("interviewer")).toBe(true);
    for (const role of ["owner", "recruiter", "hiring_manager"] as const) {
      expect(isLimitedToAssignedInterviews(role)).toBe(false);
    }
    // Hiring managers stay role-limited; interviewers are not role-limited but interview-limited.
    expect(isLimitedToAssignedRoles("interviewer")).toBe(false);
  });

  it("still gives interviewers no role or candidate access (spec 05 Req 15.3)", () => {
    for (const p of ["roles.read", "candidates.read", "pipeline.move"] as const) {
      expect(can("interviewer", p)).toBe(false);
    }
  });

  it("denies by default for unknown roles", () => {
    // @ts-expect-error testing runtime safety with an invalid role
    expect(can("admin", "workspace.read")).toBe(false);
  });

  it("only lists known permissions", () => {
    for (const role of ROLES) {
      for (const p of permissionsFor(role)) expect(PERMISSIONS_LIST).toContain(p);
    }
  });

  it("only owners can manage members and read the audit log", () => {
    for (const role of ROLES) {
      const expected = role === "owner";
      expect(can(role, "members.invite")).toBe(expected);
      expect(can(role, "members.remove")).toBe(expected);
      expect(can(role, "audit.read")).toBe(expected);
    }
  });

  it("isRole validates strings", () => {
    expect(isRole("owner")).toBe(true);
    expect(isRole("superuser")).toBe(false);
    expect(isRole(42)).toBe(false);
  });
});
