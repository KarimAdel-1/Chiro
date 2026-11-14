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
  INTERNAL: 500,
};

export function httpStatusFor(code: ErrorCode): number {
  return HTTP_STATUS[code];
}

export function isDomainError(e: unknown): e is DomainError {
  return e instanceof DomainError;
}
