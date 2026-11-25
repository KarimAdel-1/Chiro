import type { PrepStatusView } from "@ii/validation";
import { useTranslations } from "next-intl";
import { Pill } from "./kit";

/**
 * The plan's generation status (spec 05 `PrepStatus`, Req 4.7) as a pill with a text label, and
 * one safe message per failure code (`prep.error.<code>`). Messages never contain candidate
 * content.
 */

type Tr = (key: string) => string;

export function prepLabel(status: PrepStatusView, t: Tr): string {
  return t(`status.${status.status}`);
}

export function PrepStatusPill({ status }: { status: PrepStatusView }) {
  const t = useTranslations("prep");
  const tone =
    status.status === "ready"
      ? "green"
      : status.status === "failed"
        ? "red"
        : status.status === "none"
          ? "grey"
          : "violet";
  return <Pill tone={tone}>{prepLabel(status, t)}</Pill>;
}

const PREP_ERRORS = new Set([
  "PREP_NO_INPUT",
  "PREP_NO_PROFILE",
  "PREP_INVALID_OUTPUT",
  "PREP_TIMEOUT",
  "PREP_NOT_FOUND",
  "PREP_INTERVIEW_CANCELLED",
  "SAFETY_CHECK_UNAVAILABLE",
  "BUDGET_EXCEEDED",
  "AI_BUDGET_EXCEEDED",
  "ai_budget_exceeded",
  "ai_busy",
  "AI_BUSY",
  "AI_PROVIDER_UNAVAILABLE",
  "WORKFLOW_UNAVAILABLE",
  "RUN_CANCELLED",
]);

/** The message for a failed generation; the earlier plan is unchanged and editing still works. */
export function usePrepErrorMessage(): (code: string | undefined) => string {
  const t = useTranslations("prep");
  return (code) => (code && PREP_ERRORS.has(code) ? t(`error.${code}`) : t("error.default"));
}
