import type { PrepStatusView } from "@ii/validation";
import { Pill } from "./kit";

/**
 * The plan's generation status (spec 05 `PrepStatus`, Req 4.7) as a pill with a text label, and
 * one safe message per failure code. Messages never contain candidate content.
 */

const LABELS: Record<PrepStatusView["status"], string> = {
  none: "No plan yet",
  queued: "Plan queued",
  running: "Generating plan…",
  ready: "Briefing ready",
  failed: "Plan not generated",
};

export function prepLabel(status: PrepStatusView): string {
  return LABELS[status.status];
}

export function PrepStatusPill({ status }: { status: PrepStatusView }) {
  const tone =
    status.status === "ready"
      ? "green"
      : status.status === "failed"
        ? "red"
        : status.status === "none"
          ? "grey"
          : "violet";
  return <Pill tone={tone}>{LABELS[status.status]}</Pill>;
}

const PREP_ERRORS: Record<string, string> = {
  PREP_NO_INPUT:
    "This role has no requirements and its rubric no competencies, so there is nothing to plan from.",
  PREP_NO_PROFILE: "The candidate has no parsed CV, so the CV couldn't be analysed.",
  PREP_INVALID_OUTPUT: "The AI answer couldn't be used, so nothing was changed. Try again.",
  PREP_TIMEOUT: "The AI took too long, so nothing was changed. Try again.",
  PREP_NOT_FOUND: "This interview's plan couldn't be found.",
  PREP_INTERVIEW_CANCELLED: "This interview was cancelled.",
  SAFETY_CHECK_UNAVAILABLE: "The safety check couldn't run, so nothing was saved. Try again.",
  BUDGET_EXCEEDED: "The AI spending limit is reached. Write questions by hand or add templates.",
  AI_BUDGET_EXCEEDED: "The AI spending limit is reached. Write questions by hand or add templates.",
  ai_budget_exceeded: "The AI spending limit is reached. Write questions by hand or add templates.",
  ai_busy: "The AI was busy when the interview was scheduled. Generate the plan again.",
  AI_BUSY: "The AI is busy. Try again in a minute.",
  AI_PROVIDER_UNAVAILABLE: "The AI service didn't answer, so nothing was changed. Try again.",
  WORKFLOW_UNAVAILABLE: "Plan generation isn't available here yet. Write questions by hand.",
  RUN_CANCELLED: "Plan generation was stopped.",
};

/** The message for a failed generation; the earlier plan is unchanged and editing still works. */
export function prepErrorMessage(code: string | undefined): string {
  return (
    (code && PREP_ERRORS[code]) ??
    "The plan wasn't generated, and the earlier plan is unchanged. Try again, or write questions by hand."
  );
}
