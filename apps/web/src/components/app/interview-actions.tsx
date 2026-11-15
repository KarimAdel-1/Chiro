"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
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
      <SecondaryButton onClick={() => setEditing(true)}>Reschedule</SecondaryButton>
      <SecondaryButton className="text-danger" onClick={() => setCancelling(true)}>
        Cancel interview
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
        title="Cancel this interview?"
        description="A cancelled interview can't be reopened. Its plan stays readable; schedule a new interview instead."
        footer={
          <>
            <SecondaryButton onClick={() => setCancelling(false)}>Keep it</SecondaryButton>
            <PrimaryButton onClick={cancel} disabled={pending}>
              {pending ? "Cancelling…" : "Cancel interview"}
            </PrimaryButton>
          </>
        }
      >
        {error ? <FormError>{error}</FormError> : null}
        <p className="text-[13px] text-muted">The candidate&apos;s stage doesn&apos;t change.</p>
      </Dialog>
    </>
  );
}
