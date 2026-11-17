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

  it("maps the interview prep codes: 409 for conflicts, 422 for blocked text (spec 05)", () => {
    const conflicts = [
      errors.applicationClosed(),
      errors.noPublishedRubric(),
      errors.interviewStarted(),
      errors.interviewCancelled(),
      errors.planStale(),
      errors.planBusy(),
      errors.planLimitReached(),
      errors.noProfile(),
    ];
    expect(conflicts.map((e) => e.code)).toEqual([
      "APPLICATION_CLOSED",
      "NO_PUBLISHED_RUBRIC",
      "INTERVIEW_STARTED",
      "INTERVIEW_CANCELLED",
      "PLAN_STALE",
      "PLAN_BUSY",
      "PLAN_LIMIT_REACHED",
      "NO_PROFILE",
    ]);
    for (const e of conflicts) expect(httpStatusFor(e.code)).toBe(409);
    expect(errors.blockedContent().code).toBe("BLOCKED_CONTENT");
    expect(httpStatusFor(errors.blockedContent().code)).toBe(422);
  });

  it("uses one safe, non-empty message per new code", () => {
    const all = [
      errors.applicationClosed(),
      errors.noPublishedRubric(),
      errors.interviewStarted(),
      errors.interviewCancelled(),
      errors.planStale(),
      errors.planBusy(),
      errors.planLimitReached(),
      errors.blockedContent(),
      errors.noProfile(),
    ];
    for (const e of all) {
      expect(e.message.length).toBeGreaterThan(10);
      expect(e.message).toMatch(/\.$/);
    }
    expect(new Set(all.map((e) => e.message)).size).toBe(all.length);
    // The stale-plan error carries the current plan for the client; the message stays generic.
    expect(errors.planStale({ revision: 4 }).details).toEqual({ revision: 4 });
  });

  it("identifies domain errors", () => {
    expect(isDomainError(errors.forbidden())).toBe(true);
    expect(isDomainError(new Error("x"))).toBe(false);
  });
});

describe("spec 06 codes", () => {
  it("maps each new code to its design.md status with a safe message", () => {
    const cases: [ReturnType<(typeof errors)[keyof typeof errors]>, number][] = [
      [errors.desktopCodeInvalid(), 400],
      [errors.noticeChanged(), 409],
      [errors.consentRequired(), 409],
      [errors.consentMismatch(), 409],
      [errors.sessionInProgress(), 409],
      [errors.sessionNotActive(), 409],
      [errors.sessionStateInvalid(), 409],
      [errors.recordingOff(), 409],
      [errors.chunkConflict(), 409],
      [errors.uploadIncomplete(), 409],
      [errors.sttUnavailable(), 503],
      [errors.captureQuotaExceeded(), 429],
      [errors.rateLimited(1000), 429],
      [errors.practiceLimitReached(), 429],
    ];
    for (const [e, status] of cases) {
      expect(httpStatusFor(e.code)).toBe(status);
      expect(e.message.length).toBeGreaterThan(10);
      expect(e.code).toMatch(/^[A-Z_]+$/);
    }
    expect(errors.rateLimited(2500).details).toEqual({ retryAfterMs: 2500 });
  });
});
