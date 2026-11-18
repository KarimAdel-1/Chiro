/**
 * Typed domain errors. API layers map these to HTTP responses; messages must be
 * safe to show to users and must never contain secrets or candidate content.
 */

export type ErrorCode =
  | "UNAUTHENTICATED"
  | "FORBIDDEN"
  | "NOT_FOUND"
  | "VALIDATION"
  | "CONFLICT"
  | "LAST_OWNER"
  | "INVITATION_INVALID"
  | "EMAIL_NOT_VERIFIED"
  | "PAYLOAD_TOO_LARGE"
  | "UNSUPPORTED_MEDIA_TYPE"
  | "UNSUPPORTED_FILE"
  | "RUBRIC_LOCKED"
  | "STAGE_UNCHANGED"
  | "STAGE_IN_USE"
  | "DUPLICATE_APPLICATION"
  | "AI_NOT_CONFIGURED"
  | "AI_BUDGET_EXCEEDED"
  | "AI_BUSY"
  // Spec 05 (interview prep)
  | "APPLICATION_CLOSED"
  | "NO_PUBLISHED_RUBRIC"
  | "INTERVIEW_STARTED"
  | "INTERVIEW_CANCELLED"
  | "PLAN_STALE"
  | "PLAN_BUSY"
  | "PLAN_LIMIT_REACHED"
  | "BLOCKED_CONTENT"
  | "NO_PROFILE"
  // Spec 06 (desktop, live copilot, practice)
  | "DESKTOP_CODE_INVALID"
  | "NOTICE_CHANGED"
  | "CONSENT_REQUIRED"
  | "CONSENT_MISMATCH"
  | "SESSION_IN_PROGRESS"
  | "SESSION_NOT_ACTIVE"
  | "SESSION_STATE_INVALID"
  | "RECORDING_OFF"
  | "CHUNK_CONFLICT"
  | "UPLOAD_INCOMPLETE"
  | "STT_UNAVAILABLE"
  | "CAPTURE_QUOTA_EXCEEDED"
  | "RATE_LIMITED"
  | "PRACTICE_LIMIT_REACHED"
  | "ASSESSMENT_REVIEWED"
  | "ASSESSMENT_RUNNING"
  | "RATINGS_NOT_OPENED"
  | "RATINGS_UNCONFIRMED"
  | "REPORT_STALE"
  | "REPORT_APPROVED"
  | "INTERNAL";

export class DomainError extends Error {
  readonly code: ErrorCode;
  readonly details: Record<string, unknown> | undefined;

  constructor(code: ErrorCode, message: string, details?: Record<string, unknown>) {
    super(message);
    this.name = "DomainError";
    this.code = code;
    this.details = details;
  }
}

export const errors = {
  unauthenticated: () => new DomainError("UNAUTHENTICATED", "Sign in to continue."),
  forbidden: () => new DomainError("FORBIDDEN", "You don't have permission to do this."),
  notFound: (what = "Resource") => new DomainError("NOT_FOUND", `${what} not found.`),
  validation: (details?: Record<string, unknown>) =>
    new DomainError("VALIDATION", "The request is invalid.", details),
  conflict: (message: string) => new DomainError("CONFLICT", message),
  lastOwner: () => new DomainError("LAST_OWNER", "A workspace must keep at least one owner."),
  invitationInvalid: (message = "This invitation is invalid or has expired.") =>
    new DomainError("INVITATION_INVALID", message),
  emailNotVerified: () =>
    new DomainError(
      "EMAIL_NOT_VERIFIED",
      "Confirm your email address first. Check your inbox for the link.",
    ),
  payloadTooLarge: () => new DomainError("PAYLOAD_TOO_LARGE", "The request body is too large."),
  unsupportedMediaType: () =>
    new DomainError("UNSUPPORTED_MEDIA_TYPE", "Send the request body as application/json."),
  unsupportedFile: (message = "Upload a PDF or Word (.docx) file.") =>
    new DomainError("UNSUPPORTED_FILE", message),
  rubricLocked: () =>
    new DomainError(
      "RUBRIC_LOCKED",
      "This rubric version is in use and can't change. Create a new version instead.",
    ),
  stageUnchanged: () =>
    new DomainError("STAGE_UNCHANGED", "The candidate is already in this stage."),
  stageInUse: () =>
    new DomainError("STAGE_IN_USE", "Move the candidates out of this stage before removing it."),
  duplicateApplication: () =>
    new DomainError("DUPLICATE_APPLICATION", "This candidate has already applied to this role."),
  aiNotConfigured: () =>
    new DomainError(
      "AI_NOT_CONFIGURED",
      "AI drafting isn't available in this workspace. You can still write it by hand.",
    ),
  aiBudgetExceeded: () =>
    new DomainError(
      "AI_BUDGET_EXCEEDED",
      "This workspace has reached its AI spend limit for now. You can still write it by hand.",
    ),
  aiBusy: () =>
    new DomainError(
      "AI_BUSY",
      "Too many AI tasks are running in this workspace. Try again in a minute.",
    ),
  // Spec 05 (interview prep). Messages never echo candidate content or question text.
  applicationClosed: () =>
    new DomainError(
      "APPLICATION_CLOSED",
      "This application is closed. Interviews can't be scheduled.",
    ),
  noPublishedRubric: () =>
    new DomainError("NO_PUBLISHED_RUBRIC", "Publish a rubric for this role first."),
  interviewStarted: () =>
    new DomainError("INTERVIEW_STARTED", "This interview has started and can't be changed here."),
  interviewCancelled: () =>
    new DomainError("INTERVIEW_CANCELLED", "This interview was cancelled. Schedule a new one."),
  /** `details` carries the current plan, so the client can show it (Req 7.5). */
  planStale: (details?: Record<string, unknown>) =>
    new DomainError("PLAN_STALE", "The plan changed. Showing the latest version.", details),
  planBusy: () =>
    new DomainError("PLAN_BUSY", "A plan is being generated. Try again when it's done."),
  planLimitReached: () =>
    new DomainError(
      "PLAN_LIMIT_REACHED",
      "A plan can have at most 20 questions. Delete one before adding more.",
    ),
  blockedContent: () =>
    new DomainError(
      "BLOCKED_CONTENT",
      "This question touches a topic we don't allow in interviews.",
    ),
  noProfile: () =>
    new DomainError(
      "NO_PROFILE",
      "No CV analysis: this candidate has no parsed CV for this interview.",
    ),
  // Spec 06. Messages never echo transcript, CV or persona content.
  desktopCodeInvalid: () =>
    new DomainError("DESKTOP_CODE_INVALID", "This sign-in link has expired. Sign in again."),
  noticeChanged: () =>
    new DomainError(
      "NOTICE_CHANGED",
      "The recording notice changed. Read the new text to the candidate and confirm again.",
    ),
  consentRequired: () =>
    new DomainError("CONSENT_REQUIRED", "Confirm the candidate's consent before starting."),
  consentMismatch: () =>
    new DomainError("CONSENT_MISMATCH", "The session record doesn't match this session's consent."),
  sessionInProgress: () =>
    new DomainError(
      "SESSION_IN_PROGRESS",
      "This interview is already in progress elsewhere or still syncing.",
    ),
  sessionNotActive: () =>
    new DomainError("SESSION_NOT_ACTIVE", "This session isn't running any more."),
  sessionStateInvalid: () =>
    new DomainError("SESSION_STATE_INVALID", "This session can't move to that state."),
  recordingOff: () =>
    new DomainError("RECORDING_OFF", "Recording is off for this session; nothing can be uploaded."),
  chunkConflict: () =>
    new DomainError(
      "CHUNK_CONFLICT",
      "A recording part was sent twice with different content. Stop and report it.",
    ),
  uploadIncomplete: (details?: Record<string, unknown>) =>
    new DomainError("UPLOAD_INCOMPLETE", "Some recording parts are still missing.", details),
  sttUnavailable: () =>
    new DomainError(
      "STT_UNAVAILABLE",
      "Live transcription is unavailable right now. Recording continues.",
    ),
  captureQuotaExceeded: () =>
    new DomainError(
      "CAPTURE_QUOTA_EXCEEDED",
      "This workspace has used its live minutes, or the session reached its maximum length.",
    ),
  rateLimited: (retryAfterMs: number) =>
    new DomainError("RATE_LIMITED", "Too many requests. Try again in a moment.", { retryAfterMs }),
  practiceLimitReached: () =>
    new DomainError(
      "PRACTICE_LIMIT_REACHED",
      "This workspace has reached today's practice limit. Try again tomorrow.",
    ),
  // Spec 03: the post-interview review.
  assessmentReviewed: () =>
    new DomainError(
      "ASSESSMENT_REVIEWED",
      "This review has your changes. Re-running the analysis discards them; confirm to continue.",
    ),
  assessmentRunning: () =>
    new DomainError("ASSESSMENT_RUNNING", "The analysis is running. Try again when it's done."),
  ratingsNotOpened: () =>
    new DomainError(
      "RATINGS_NOT_OPENED",
      "Open every rating before accepting them all, so each one gets a look.",
    ),
  ratingsUnconfirmed: () =>
    new DomainError("RATINGS_UNCONFIRMED", "Confirm every rating before approving the report."),
  reportStale: (details?: Record<string, unknown>) =>
    new DomainError("REPORT_STALE", "The report changed. Showing the latest version.", details),
  reportApproved: () =>
    new DomainError("REPORT_APPROVED", "This report is approved and can't be changed."),
};

const HTTP_STATUS: Record<ErrorCode, number> = {
  UNAUTHENTICATED: 401,
  FORBIDDEN: 403,
  NOT_FOUND: 404,
  VALIDATION: 400,
  CONFLICT: 409,
  LAST_OWNER: 409,
  INVITATION_INVALID: 410,
  EMAIL_NOT_VERIFIED: 403,
  PAYLOAD_TOO_LARGE: 413,
  UNSUPPORTED_MEDIA_TYPE: 415,
  UNSUPPORTED_FILE: 415,
  AI_NOT_CONFIGURED: 503,
  AI_BUDGET_EXCEEDED: 429,
  AI_BUSY: 429,
  RUBRIC_LOCKED: 409,
  STAGE_UNCHANGED: 409,
  STAGE_IN_USE: 409,
  DUPLICATE_APPLICATION: 409,
  APPLICATION_CLOSED: 409,
  NO_PUBLISHED_RUBRIC: 409,
  INTERVIEW_STARTED: 409,
  INTERVIEW_CANCELLED: 409,
  PLAN_STALE: 409,
  PLAN_BUSY: 409,
  PLAN_LIMIT_REACHED: 409,
  BLOCKED_CONTENT: 422,
  NO_PROFILE: 409,
  DESKTOP_CODE_INVALID: 400,
  NOTICE_CHANGED: 409,
  CONSENT_REQUIRED: 409,
  CONSENT_MISMATCH: 409,
  SESSION_IN_PROGRESS: 409,
  SESSION_NOT_ACTIVE: 409,
  SESSION_STATE_INVALID: 409,
  RECORDING_OFF: 409,
  CHUNK_CONFLICT: 409,
  UPLOAD_INCOMPLETE: 409,
  STT_UNAVAILABLE: 503,
  CAPTURE_QUOTA_EXCEEDED: 429,
  RATE_LIMITED: 429,
  PRACTICE_LIMIT_REACHED: 429,
  ASSESSMENT_REVIEWED: 409,
  ASSESSMENT_RUNNING: 409,
  RATINGS_NOT_OPENED: 409,
  RATINGS_UNCONFIRMED: 409,
  REPORT_STALE: 409,
  REPORT_APPROVED: 409,
  INTERNAL: 500,
};

export function httpStatusFor(code: ErrorCode): number {
  return HTTP_STATUS[code];
}

export function isDomainError(e: unknown): e is DomainError {
  return e instanceof DomainError;
}
