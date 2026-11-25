"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import type {
  InterviewView,
  SchedulableApplicationView,
  ScheduleOptionsView,
} from "@/lib/views/interviews";
import { Icon } from "../icons";
import { defaultLabel } from "@/i18n/labels";
import { cx } from "../ui";
import {
  Dialog,
  fieldErrors,
  FormError,
  PrimaryButton,
  SecondaryButton,
  SelectInput,
  TextArea,
  TextInput,
} from "./forms";

/**
 * "Schedule interview" and "Reschedule" (spec 05 Req 2.1, 2.5, 10.3): round, date and time,
 * planned duration (prefilled from the round), interviewers and a note. The server picks and
 * locks the role's latest published rubric version; nothing here changes a stage. Field errors
 * come from the API's VALIDATION details.
 */

/** `YYYY-MM-DDTHH:mm` in the browser's zone, for `<input type="datetime-local">`. */
function toLocalInput(d: Date): string {
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function tomorrowAtTen(): string {
  const d = new Date();
  d.setDate(d.getDate() + 1);
  d.setHours(10, 0, 0, 0);
  return toLocalInput(d);
}

export function ScheduleInterviewDialog({
  open,
  onClose,
  workspaceId,
  options,
  applications,
  currentUserId,
  interview,
  onDone,
}: {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  options: ScheduleOptionsView;
  /** Applications to choose from; one means it's fixed (scheduling from a candidate). */
  applications: SchedulableApplicationView[];
  currentUserId?: string;
  /** Set to reschedule this interview instead of scheduling a new one. */
  interview?: InterviewView;
  onDone?: () => void;
}) {
  const t = useTranslations("schedule");
  const c = useTranslations("common");
  const td = useTranslations("defaults");
  const router = useRouter();
  const editing = Boolean(interview);
  const firstRound = options.roundTypes[0];
  const [applicationId, setApplicationId] = useState(
    interview?.applicationId ?? applications[0]?.id ?? "",
  );
  const [roundType, setRoundType] = useState(interview?.roundType ?? firstRound?.key ?? "");
  const [when, setWhen] = useState(() =>
    interview ? toLocalInput(new Date(interview.scheduledAt)) : tomorrowAtTen(),
  );
  const [duration, setDuration] = useState(
    String(interview?.plannedDurationMin ?? firstRound?.defaultDurationMin ?? 45),
  );
  const [durationTouched, setDurationTouched] = useState(editing);
  const [interviewers, setInterviewers] = useState<string[]>(() => {
    if (interview) return interview.interviewers.map((i) => i.userId);
    return currentUserId && options.interviewers.some((m) => m.userId === currentUserId)
      ? [currentUserId]
      : [];
  });
  const [note, setNote] = useState(interview?.note ?? "");
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  const chosen = applications.find((a) => a.id === applicationId);
  const pickRound = (key: string) => {
    setRoundType(key);
    const r = options.roundTypes.find((x) => x.key === key);
    if (r && !durationTouched) setDuration(String(r.defaultDurationMin));
  };
  const toggle = (id: string) =>
    setInterviewers((list) => (list.includes(id) ? list.filter((x) => x !== id) : [...list, id]));

  async function submit() {
    setPending(true);
    setError(null);
    setFields({});
    const at = new Date(when);
    if (Number.isNaN(at.getTime())) {
      setPending(false);
      return setFields({ scheduledAt: t("chooseDate") });
    }
    const body = {
      roundType,
      scheduledAt: at.toISOString(),
      plannedDurationMin: Number(duration),
      interviewerIds: interviewers,
      note: note.trim() || null,
    };
    const res = interview
      ? await api(`/workspaces/${workspaceId}/interviews/${interview.id}`, {
          method: "PATCH",
          body,
        })
      : await api(`/workspaces/${workspaceId}/interviews`, {
          method: "POST",
          body: { ...body, applicationId, note: body.note ?? undefined },
        });
    setPending(false);
    if (!res.ok) {
      if (res.error.code === "VALIDATION") {
        const f = fieldErrors(res.error.details);
        setFields(f);
        if (Object.keys(f).length === 0) setError(res.error.message);
        return;
      }
      return setError(res.error.message);
    }
    onClose();
    onDone?.();
    router.refresh();
  }

  return (
    <Dialog
      open={open}
      onClose={onClose}
      title={editing ? t("reschedule") : t("title")}
      description={
        chosen
          ? `${chosen.candidateName} · ${chosen.roleTitle}`
          : interview
            ? `${interview.candidateName} · ${interview.roleTitle}`
            : undefined
      }
      footer={
        <>
          <SecondaryButton onClick={onClose}>{c("cancel")}</SecondaryButton>
          <PrimaryButton
            onClick={submit}
            disabled={pending || !roundType || (!editing && !applicationId)}
          >
            {pending ? c("saving") : editing ? c("save") : t("submit")}
          </PrimaryButton>
        </>
      }
    >
      <div className="grid gap-4">
        {error ? <FormError>{error}</FormError> : null}
        {!editing && applications.length === 0 ? (
          <p className="rounded-2xl border border-dashed border-line p-4 text-[13px] text-subtle">
            {t("noApplications")}
          </p>
        ) : null}
        {!editing && applications.length > 1 ? (
          <SelectInput
            label={t("candidateRole")}
            value={applicationId}
            error={fields.applicationId}
            onChange={(e) => setApplicationId(e.target.value)}
          >
            {applications.map((a) => (
              <option key={a.id} value={a.id}>
                {a.candidateName} · {a.roleTitle}
              </option>
            ))}
          </SelectInput>
        ) : null}
        <div className="grid gap-4 sm:grid-cols-2">
          <SelectInput
            label={t("round")}
            value={roundType}
            error={fields.roundType}
            onChange={(e) => pickRound(e.target.value)}
          >
            {options.roundTypes.map((r) => (
              <option key={r.key} value={r.key}>
                {defaultLabel(td, "round", r.label)}
              </option>
            ))}
          </SelectInput>
          <TextInput
            label={t("duration")}
            type="number"
            inputMode="numeric"
            min={10}
            max={240}
            step={5}
            value={duration}
            error={fields.plannedDurationMin}
            onChange={(e) => {
              setDuration(e.target.value);
              setDurationTouched(true);
            }}
          />
        </div>
        <TextInput
          label={t("dateTime")}
          type="datetime-local"
          value={when}
          error={fields.scheduledAt}
          hint={t("timeZoneHint")}
          onChange={(e) => setWhen(e.target.value)}
        />
        <fieldset>
          <legend className="text-[12.5px] font-medium">{t("interviewers")}</legend>
          {options.interviewers.length === 0 ? (
            <p className="mt-2 text-[12.5px] text-subtle">{t("noInterviewers")}</p>
          ) : (
            <div className="mt-2 grid gap-1.5 sm:grid-cols-2">
              {options.interviewers.map((m) => {
                const on = interviewers.includes(m.userId);
                return (
                  <label
                    key={m.userId}
                    className={cx(
                      "flex min-w-0 cursor-pointer items-center gap-3 rounded-2xl border px-3.5 py-2.5 text-[13px] transition-colors has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-accent",
                      on ? "border-ink bg-surface" : "border-line hover:bg-surface",
                    )}
                  >
                    <input
                      type="checkbox"
                      checked={on}
                      onChange={() => toggle(m.userId)}
                      className="h-4 w-4 shrink-0 accent-[#0d0d10]"
                    />
                    <span className="min-w-0 flex-1 truncate">{m.name}</span>
                    {on ? <Icon name="check" className="h-4 w-4 shrink-0" /> : null}
                  </label>
                );
              })}
            </div>
          )}
          {fields.interviewerIds ? (
            <p className="mt-1.5 text-[12px] text-danger">{fields.interviewerIds}</p>
          ) : (
            <p className="mt-1.5 text-[12px] text-subtle">{t("hmHint")}</p>
          )}
        </fieldset>
        <TextArea
          label={t("note")}
          hint={t("noteHint")}
          maxLength={1000}
          rows={3}
          value={note}
          error={fields.note}
          onChange={(e) => setNote(e.target.value)}
        />
      </div>
    </Dialog>
  );
}

/** A button that opens the dialog (the board, the candidate profile and drawer). */
export function ScheduleInterviewButton({
  workspaceId,
  options,
  applications,
  currentUserId,
  label,
  variant = "primary",
  className,
  initialOpen = false,
}: {
  workspaceId: string;
  options: ScheduleOptionsView;
  applications: SchedulableApplicationView[];
  currentUserId?: string;
  label?: string;
  variant?: "primary" | "secondary";
  className?: string;
  /** Open the form on first render (linked from the top bar). */
  initialOpen?: boolean;
}) {
  const t = useTranslations("schedule");
  const [open, setOpen] = useState(initialOpen);
  const Button = variant === "primary" ? PrimaryButton : SecondaryButton;
  return (
    <>
      <Button className={className} onClick={() => setOpen(true)}>
        <Icon name="calendar" className="h-4 w-4" /> {label ?? t("title")}
      </Button>
      {open ? (
        <ScheduleInterviewDialog
          open
          onClose={() => setOpen(false)}
          workspaceId={workspaceId}
          options={options}
          applications={applications}
          currentUserId={currentUserId}
        />
      ) : null}
    </>
  );
}
