import { describe, expect, it } from "vitest";
import {
  can,
  canEditPolicy,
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
          "assessments.read",
          "candidates.read",
          "interviews.read",
          "members.read",
          "pipeline.move",
          "practice.run",
          "roles.read",
          "sessions.read",
          "workspace.read",
        ],
        "interviewer": [
          "assessments.read",
          "assessments.review",
          "interviews.read",
          "plans.edit",
          "practice.run",
          "recordings.play",
          "sessions.read",
          "sessions.run",
          "workspace.read",
        ],
        "owner": [
          "assessments.read",
          "assessments.review",
          "audit.read",
          "candidates.manage",
          "candidates.read",
          "capture_settings.manage",
          "interviews.manage",
          "interviews.read",
          "invitations.revoke",
          "members.invite",
          "members.read",
          "members.remove",
          "members.update_role",
          "pipeline.move",
          "plans.edit",
          "policies.edit",
          "practice.run",
          "recordings.play",
          "roles.manage",
          "roles.read",
          "sessions.read",
          "sessions.run",
          "workspace.read",
          "workspace.update",
        ],
        "recruiter": [
          "assessments.read",
          "assessments.review",
          "candidates.manage",
          "candidates.read",
          "interviews.manage",
          "interviews.read",
          "members.read",
          "pipeline.move",
          "plans.edit",
          "practice.run",
          "recordings.play",
          "roles.manage",
          "roles.read",
          "sessions.read",
          "sessions.run",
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

describe("spec 06 permissions", () => {
  it("lets owners, recruiters and interviewers run sessions; never hiring managers (D2, D15)", () => {
    expect(can("owner", "sessions.run")).toBe(true);
    expect(can("recruiter", "sessions.run")).toBe(true);
    expect(can("interviewer", "sessions.run")).toBe(true);
    expect(can("hiring_manager", "sessions.run")).toBe(false);
  });

  it("gives hiring managers session status only: no recordings (D15)", () => {
    expect(can("hiring_manager", "sessions.read")).toBe(true);
    expect(can("hiring_manager", "recordings.play")).toBe(false);
  });

  it("keeps capture settings with owners", () => {
    for (const role of ["recruiter", "hiring_manager", "interviewer"] as const)
      expect(can(role, "capture_settings.manage")).toBe(false);
    expect(can("owner", "capture_settings.manage")).toBe(true);
  });

  it("lets every role practise (spec 06 design: practice.run for all four roles)", () => {
    for (const role of ["owner", "recruiter", "hiring_manager", "interviewer"] as const)
      expect(can(role, "practice.run")).toBe(true);
  });
});

describe("spec 03 permissions (D6, D7)", () => {
  it("owners, recruiters and interviewers review; hiring managers only read approved work", () => {
    for (const role of ["owner", "recruiter", "interviewer"] as const)
      expect(can(role, "assessments.review")).toBe(true);
    expect(can("hiring_manager", "assessments.review")).toBe(false);
    for (const role of ROLES) expect(can(role, "assessments.read")).toBe(true);
  });

  it("policy: owners always; recruiters only when the owner allows; never the others", () => {
    expect(canEditPolicy("owner", false)).toBe(true);
    expect(canEditPolicy("recruiter", false)).toBe(false);
    expect(canEditPolicy("recruiter", true)).toBe(true);
    expect(canEditPolicy("hiring_manager", true)).toBe(false);
    expect(canEditPolicy("interviewer", true)).toBe(false);
  });
});
