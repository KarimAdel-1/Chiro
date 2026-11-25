"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import type { StageView } from "@/lib/views/roles";
import { cx } from "../ui";
import { Dialog, FormError, PrimaryButton, SecondaryButton, TextArea } from "./forms";
import { StageChip } from "./kit";

/**
 * Move an application to another stage (Req 10.2–10.5). A person picks the stage; the optional
 * note goes on the timeline. Keyboard-operable radio list, no drag-and-drop.
 */
export function MoveStageDialog({
  open,
  onClose,
  onMoved,
  workspaceId,
  applicationId,
  candidateName,
  roleTitle,
  currentStageId,
  stages,
}: {
  open: boolean;
  onClose: () => void;
  onMoved?: () => void;
  workspaceId: string;
  applicationId: string;
  candidateName: string;
  roleTitle: string;
  currentStageId: string;
  stages: StageView[];
}) {
  const t = useTranslations("moveStage");
  const c = useTranslations("common");
  const router = useRouter();
  const [target, setTarget] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function submit() {
    if (!target) return;
    setPending(true);
    setError(null);
    const res = await api(`/workspaces/${workspaceId}/applications/${applicationId}/stage`, {
      method: "POST",
      body: { toStageId: target, ...(note.trim() ? { note: note.trim() } : {}) },
    });
    setPending(false);
    if (!res.ok) return setError(res.error.message);
    setTarget(null);
    setNote("");
    onClose();
    onMoved?.();
    router.refresh();
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={t("title")}
      description={`${candidateName} · ${roleTitle}`}
      footer={
        <>
          <SecondaryButton onClick={onClose}>{c("cancel")}</SecondaryButton>
          <PrimaryButton onClick={submit} disabled={!target || pending}>
            {pending ? t("moving") : t("move")}
          </PrimaryButton>
        </>
      }
    >
      <div className="grid gap-4">
        {error ? <FormError>{error}</FormError> : null}
        <fieldset>
          <legend className="text-[12.5px] font-medium">{t("newStage")}</legend>
          <div className="mt-2 grid gap-1.5" role="radiogroup">
            {stages.map((s) => {
              const current = s.id === currentStageId;
              const on = target === s.id;
              return (
                <label
                  key={s.id}
                  className={cx(
                    "flex cursor-pointer items-center justify-between gap-3 rounded-2xl border px-3.5 py-2.5 transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent",
                    on ? "border-ink bg-surface" : "border-line hover:bg-surface",
                    current && "cursor-default opacity-60 hover:bg-transparent",
                  )}
                >
                  <span className="flex items-center gap-3">
                    <input
                      type="radio"
                      name="stage"
                      value={s.id}
                      checked={on}
                      disabled={current}
                      onChange={() => setTarget(s.id)}
                      className="h-4 w-4 accent-[#0d0d10]"
                    />
                    <StageChip stage={s} />
                  </span>
                  {current ? <span className="text-[12px] text-subtle">{t("current")}</span> : null}
                </label>
              );
            })}
          </div>
        </fieldset>
        <TextArea
          label={t("note")}
          hint={t("noteHint")}
          maxLength={500}
          rows={3}
          value={note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </Dialog>
  );
}
