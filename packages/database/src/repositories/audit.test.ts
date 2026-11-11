import { describe, expect, it } from "vitest";
import { assertSafeMetadata } from "./audit";

describe("assertSafeMetadata", () => {
  it("allows plain descriptive metadata", () => {
    expect(() => assertSafeMetadata({ fromRole: "recruiter", toRole: "owner" })).not.toThrow();
  });

  it.each([
    "token",
    "inviteToken",
    "secret",
    "password",
    "storageKey",
    "signedUrl",
    "transcript",
    "cvText",
  ])("rejects sensitive key %s", (key) => {
    expect(() => assertSafeMetadata({ [key]: "x" })).toThrow(/not allowed/);
  });

  it("checks nested objects", () => {
    expect(() => assertSafeMetadata({ details: { authorization: "Bearer x" } })).toThrow();
  });
});
