"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import type { InterviewView, ScheduleOptionsView } from "@/lib/views/interviews";
import { Dialog, FormError, PrimaryButton, SecondaryButton } from "./forms";
import { ScheduleInterviewDialog } from "./schedule-interview";

/**
 * Reschedule, reassign and cancel a `scheduled` interview (spec 05 Req 2.5, D10). Cancelling is
 * final: the plan stays readable and a new interview is scheduled instead.
 */
export function InterviewActions({
  workspaceId,
  interview,
  options,
}: {
  workspaceId: string;
  interview: InterviewView;
  options: ScheduleOptionsView;
}) {
  const router = useRouter();
  const t = useTranslations("interviewActions");
  const [editing, setEditing] = useState(false);
  const [cancelling, setCancelling] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (interview.status !== "scheduled") return null;

  async function cancel() {
    setPending(true);
    setError(null);
    const res = await api(`/workspaces/${workspaceId}/interviews/${interview.id}/cancel`, {
      method: "POST",
    });
    setPending(false);
    if (!res.ok) return setError(res.error.message);
    setCancelling(false);
    router.refresh();
  }

  return (
    <>
      <SecondaryButton onClick={() => setEditing(true)}>{t("reschedule")}</SecondaryButton>
      <SecondaryButton className="text-danger" onClick={() => setCancelling(true)}>
        {t("cancel")}
      </SecondaryButton>
      {editing ? (
        <ScheduleInterviewDialog
          open
          onClose={() => setEditing(false)}
          workspaceId={workspaceId}
          options={options}
          applications={[]}
          interview={interview}
        />
      ) : null}
      <Dialog
        open={cancelling}
        onClose={() => setCancelling(false)}
        title={t("cancelTitle")}
        description={t("cancelBody")}
        footer={
          <>
            <SecondaryButton onClick={() => setCancelling(false)}>{t("keep")}</SecondaryButton>
            <PrimaryButton onClick={cancel} disabled={pending}>
              {pending ? t("cancelling") : t("cancel")}
            </PrimaryButton>
          </>
        }
      >
        {error ? <FormError>{error}</FormError> : null}
        <p className="text-[13px] text-muted">{t("stageSame")}</p>
      </Dialog>
    </>
  );
}
