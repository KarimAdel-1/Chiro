import { describe, expect, it } from "vitest";
import { can, isRole, permissionsFor, PERMISSIONS_LIST, ROLES } from "./permissions";

describe("permissions", () => {
  it("matches the reviewed permission matrix", () => {
    // Changing this snapshot is a deliberate security decision: review it.
    const matrix = Object.fromEntries(ROLES.map((r) => [r, [...permissionsFor(r)].sort()]));
    expect(matrix).toMatchInlineSnapshot(`
      {
        "hiring_manager": [
          "members.read",
          "workspace.read",
        ],
        "interviewer": [
          "workspace.read",
        ],
        "owner": [
          "audit.read",
          "invitations.revoke",
          "members.invite",
          "members.read",
          "members.remove",
          "members.update_role",
          "workspace.read",
          "workspace.update",
        ],
        "recruiter": [
          "members.read",
          "workspace.read",
        ],
      }
    `);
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
