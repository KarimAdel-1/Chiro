"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import type { ApplicationView } from "@/lib/views/candidates";
import type { ScheduleOptionsView } from "@/lib/views/interviews";
import type { StageView } from "@/lib/views/roles";
import { FormError, PrimaryButton, SecondaryButton, SelectInput, TextArea } from "./forms";
import { Panel, PanelHeader, StageChip } from "./kit";
import { MoveStageDialog } from "./move-stage";
import { ScheduleInterviewDialog } from "./schedule-interview";

const dateFmt = (locale: string) =>
  new Intl.DateTimeFormat(locale === "en" ? undefined : locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/** The candidate's applications with "Move stage" (Req 9, 10.5). */
export function ApplicationsPanel({
  base,
  workspaceId,
  candidateName,
  applications,
  stages,
  canMove,
  schedule = null,
}: {
  base: string;
  workspaceId: string;
  candidateName: string;
  applications: ApplicationView[];
  stages: StageView[];
  canMove: boolean;
  /** "Schedule interview" per application, for `interviews.manage` (spec 05 Req 10.3). */
  schedule?: { options: ScheduleOptionsView; currentUserId: string } | null;
}) {
  const t = useTranslations("applications");
  const tc = useTranslations("candidates");
  const locale = useLocale();
  const [moving, setMoving] = useState<ApplicationView | null>(null);
  const [scheduling, setScheduling] = useState<ApplicationView | null>(null);
  const position = (id: string) => stages.find((s) => s.id === id)?.position ?? 0;
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader title={t("title")} subtitle={t("subtitle")} />
      {applications.length === 0 ? (
        <p className="mt-4 text-[13px] text-subtle">{t("none")}</p>
      ) : (
        <ul className="mt-4 space-y-2">
          {applications.map((a) => (
            <li
              key={a.id}
              className="flex flex-wrap items-center gap-3 rounded-2xl border border-line/70 bg-white/80 p-3"
            >
              <div className="min-w-0 flex-1 text-[13px]">
                <Link href={`${base}/roles/${a.roleId}`} className="font-medium hover:underline">
                  {a.roleTitle}
                </Link>
                <p className="text-[12px] text-subtle">
                  {t("applied", { date: dateFmt(locale).format(new Date(a.createdAt)) })}
                </p>
              </div>
              <StageChip stage={{ ...a.stage, position: position(a.stage.id) }} />
              {canMove ? (
                <SecondaryButton onClick={() => setMoving(a)}>{tc("moveStage")}</SecondaryButton>
              ) : null}
              {schedule && a.stage.kind === "active" ? (
                <SecondaryButton onClick={() => setScheduling(a)}>{tc("schedule")}</SecondaryButton>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {moving ? (
        <MoveStageDialog
          key={moving.id}
          open
          onClose={() => setMoving(null)}
          workspaceId={workspaceId}
          applicationId={moving.id}
          candidateName={candidateName}
          roleTitle={moving.roleTitle}
          currentStageId={moving.stage.id}
          stages={stages}
        />
      ) : null}
      {scheduling && schedule ? (
        <ScheduleInterviewDialog
          key={scheduling.id}
          open
          onClose={() => setScheduling(null)}
          workspaceId={workspaceId}
          options={schedule.options}
          applications={[{ id: scheduling.id, candidateName, roleTitle: scheduling.roleTitle }]}
          currentUserId={schedule.currentUserId}
        />
      ) : null}
    </Panel>
  );
}

/** Add a note to one of the candidate's applications (Req 11.2). */
export function NoteForm({
  workspaceId,
  applications,
}: {
  workspaceId: string;
  applications: ApplicationView[];
}) {
  const t = useTranslations("applications");
  const c = useTranslations("common");
  const router = useRouter();
  const [applicationId, setApplicationId] = useState(applications[0]?.id ?? "");
  const [body, setBody] = useState("");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (applications.length === 0) return null;

  async function submit() {
    setPending(true);
    setError(null);
    const res = await api(`/workspaces/${workspaceId}/applications/${applicationId}/notes`, {
      method: "POST",
      body: { body: body.trim() },
    });
    setPending(false);
    if (!res.ok) return setError(res.error.message);
    setBody("");
    router.refresh();
  }

  return (
    <div className="grid gap-3 rounded-2xl border border-line/70 bg-white/80 p-4">
      {error ? <FormError>{error}</FormError> : null}
      {applications.length > 1 ? (
        <SelectInput
          label={t("role")}
          value={applicationId}
          onChange={(e) => setApplicationId(e.target.value)}
        >
          {applications.map((a) => (
            <option key={a.id} value={a.id}>
              {a.roleTitle}
            </option>
          ))}
        </SelectInput>
      ) : null}
      <TextArea
        label={t("addNote")}
        rows={3}
        maxLength={2000}
        value={body}
        onChange={(e) => setBody(e.target.value)}
        placeholder={t("notePlaceholder")}
      />
      <div className="flex justify-end">
        <PrimaryButton onClick={submit} disabled={!body.trim() || pending}>
          {pending ? c("saving") : t("addNoteButton")}
        </PrimaryButton>
      </div>
    </div>
  );
}
