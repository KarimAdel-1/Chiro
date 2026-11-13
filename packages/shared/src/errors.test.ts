import { describe, expect, it } from "vitest";
import { errors, httpStatusFor, isDomainError } from "./errors";

describe("domain errors", () => {
  it("maps codes to HTTP statuses", () => {
    expect(httpStatusFor(errors.unauthenticated().code)).toBe(401);
    expect(httpStatusFor(errors.forbidden().code)).toBe(403);
    expect(httpStatusFor(errors.notFound().code)).toBe(404);
    expect(httpStatusFor(errors.validation().code)).toBe(400);
    expect(httpStatusFor(errors.lastOwner().code)).toBe(409);
    expect(httpStatusFor(errors.invitationInvalid().code)).toBe(410);
    expect(httpStatusFor(errors.emailNotVerified().code)).toBe(403);
    expect(httpStatusFor(errors.payloadTooLarge().code)).toBe(413);
    expect(httpStatusFor(errors.unsupportedMediaType().code)).toBe(415);
    expect(httpStatusFor(errors.unsupportedFile().code)).toBe(415);
    expect(httpStatusFor(errors.rubricLocked().code)).toBe(409);
    expect(httpStatusFor(errors.stageUnchanged().code)).toBe(409);
    expect(httpStatusFor(errors.stageInUse().code)).toBe(409);
    expect(httpStatusFor(errors.duplicateApplication().code)).toBe(409);
  });

  it("identifies domain errors", () => {
    expect(isDomainError(errors.forbidden())).toBe(true);
    expect(isDomainError(new Error("x"))).toBe(false);
  });
});
