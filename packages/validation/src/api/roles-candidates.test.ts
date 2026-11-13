import { describe, expect, it } from "vitest";
import {
  CandidateProfileData,
  CreateCandidateInput,
  CreateRoleInput,
  MoveStageInput,
  ReplaceStagesInput,
  SaveRubricInput,
  UpdateRoleInput,
} from "../index";

const anchors = { below: "b", partially_meets: "p", meets: "m", exceeds: "e" };
const uuid = "11111111-1111-4111-8111-111111111111";

describe("role schemas", () => {
  it("trims, defaults and blanks optional text to null", () => {
    const r = CreateRoleInput.parse({ title: "  Backend Engineer ", team: " " });
    expect(r).toMatchObject({
      title: "Backend Engineer",
      team: null,
      status: "draft",
      description: "",
    });
  });

  it("rejects short titles and empty updates", () => {
    expect(CreateRoleInput.safeParse({ title: "x" }).success).toBe(false);
    expect(UpdateRoleInput.safeParse({}).success).toBe(false);
  });

  it("requires all four anchors and unique competency names", () => {
    const c = { name: "System design", anchors };
    expect(SaveRubricInput.safeParse({ competencies: [c] }).success).toBe(true);
    expect(
      SaveRubricInput.safeParse({ competencies: [{ name: "X design", anchors: { below: "b" } }] })
        .success,
    ).toBe(false);
    expect(
      SaveRubricInput.safeParse({ competencies: [c, { ...c, name: "system DESIGN" }] }).success,
    ).toBe(false);
  });

  it("validates stage lists", () => {
    const ok = [
      { key: "applied", label: "Applied", kind: "active" },
      { key: "hired", label: "Hired", kind: "hired" },
    ];
    expect(ReplaceStagesInput.safeParse({ stages: ok }).success).toBe(true);
    expect(ReplaceStagesInput.safeParse({ stages: [ok[0], ok[0]] }).success).toBe(false);
    expect(
      ReplaceStagesInput.safeParse({
        stages: [ok[1], { key: "lost", label: "Lost", kind: "closed" }],
      }).success,
    ).toBe(false);
    expect(
      ReplaceStagesInput.safeParse({ stages: [{ ...ok[0], key: "Bad Key" }, ok[1]] }).success,
    ).toBe(false);
  });
});

describe("candidate schemas", () => {
  it("lower-cases email, treats empty as null and has no demographic fields", () => {
    const c = CreateCandidateInput.parse({ fullName: "Maya Okafor", email: " Maya@Example.COM " });
    expect(c.email).toBe("maya@example.com");
    expect(CreateCandidateInput.parse({ fullName: "Maya Okafor", email: "" }).email).toBeNull();
    const parsed = CreateCandidateInput.parse({ fullName: "Maya", age: 30, gender: "f" } as never);
    expect(parsed).not.toHaveProperty("age");
    expect(parsed).not.toHaveProperty("gender");
  });

  it("only accepts http(s) links, at most five", () => {
    expect(
      CreateCandidateInput.safeParse({ fullName: "Maya", links: ["javascript:alert(1)"] }).success,
    ).toBe(false);
    expect(
      CreateCandidateInput.safeParse({
        fullName: "Maya",
        links: Array(6).fill("https://example.com"),
      }).success,
    ).toBe(false);
  });

  it("limits stage-move notes", () => {
    expect(MoveStageInput.safeParse({ toStageId: uuid, note: "x".repeat(501) }).success).toBe(
      false,
    );
    expect(MoveStageInput.parse({ toStageId: uuid, note: "" }).note).toBeNull();
  });

  it("requires every profile fact to have a CV span or an author", () => {
    const fact = (source: unknown) => ({ id: "f_abcdefgh", text: "React", source });
    expect(
      CandidateProfileData.safeParse({
        skills: [fact({ kind: "cv", charStart: 10, charEnd: 15, quote: "React" })],
      }).success,
    ).toBe(true);
    expect(
      CandidateProfileData.safeParse({ skills: [fact({ kind: "added", by: uuid })] }).success,
    ).toBe(true);
    expect(CandidateProfileData.safeParse({ skills: [fact(undefined)] }).success).toBe(false);
    expect(
      CandidateProfileData.safeParse({
        skills: [fact({ kind: "cv", charStart: 15, charEnd: 10, quote: "React" })],
      }).success,
    ).toBe(false);
  });
});
