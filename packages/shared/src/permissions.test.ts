import { describe, expect, it } from "vitest";
import {
  can,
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
          "members.read",
          "pipeline.move",
          "roles.read",
          "workspace.read",
        ],
        "interviewer": [
          "workspace.read",
        ],
        "owner": [
          "audit.read",
          "candidates.manage",
          "candidates.read",
          "invitations.revoke",
          "members.invite",
          "members.read",
          "members.remove",
          "members.update_role",
          "pipeline.move",
          "roles.manage",
          "roles.read",
          "workspace.read",
          "workspace.update",
        ],
        "recruiter": [
          "candidates.manage",
          "candidates.read",
          "members.read",
          "pipeline.move",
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
