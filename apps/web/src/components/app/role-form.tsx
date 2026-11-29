"use client";

import { INTERVIEW_LANGUAGES, JOB_ROLE_STATUSES, LANGUAGE_NAMES } from "@ii/shared";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import type { PersonView, RoleDetailView } from "@/lib/views/roles";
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

type RoleFormValues = Pick<
  RoleDetailView,
  | "title"
  | "team"
  | "seniority"
  | "employmentType"
  | "locationType"
  | "salaryRange"
  | "status"
  | "interviewLanguage"
  | "description"
> & { hiringManagerIds: string[] };

const EMPTY: RoleFormValues = {
  title: "",
  team: null,
  seniority: null,
  employmentType: null,
  locationType: null,
  salaryRange: null,
  // A new role is usually one you're hiring for now; it can be saved as a draft under details.
  status: "open",
  interviewLanguage: "en",
  description: "",
  hiringManagerIds: [],
};

/** Fields under "More details": opened when one of them has an error. */
const DETAIL_FIELDS = new Set([
  "team",
  "seniority",
  "employmentType",
  "locationType",
  "salaryRange",
  "status",
  "hiringManagerIds",
]);

/**
 * Create or edit a job role (Req 2.1). The essentials (title, job description, interview
 * language) come first; the rest is under "More details", with defaults (open, no team). Creating goes to the new role's page; editing refreshes
 * the current one. Field errors come from the API's validation response.
 */
export function RoleFormDialog({
  open,
  onClose,
  workspaceId,
  base,
  hiringManagers,
  role,
}: {
  open: boolean;
  onClose: () => void;
  workspaceId: string;
  base: string;
  /** Members with the hiring-manager role, who can be assigned. */
  hiringManagers: PersonView[];
  /** The role being edited; omit to create one. */
  role?: RoleDetailView;
}) {
  const t = useTranslations("roleForm");
  const tr = useTranslations("roles");
  const c = useTranslations("common");
  const router = useRouter();
  const initial: RoleFormValues = role
    ? { ...role, hiringManagerIds: role.hiringManagers.map((m) => m.userId) }
    : EMPTY;
  const [managers, setManagers] = useState<string[]>(initial.hiringManagerIds);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (k: string) => String(data.get(k) ?? "");
    const body = {
      title: text("title"),
      team: text("team"),
      seniority: text("seniority"),
      employmentType: text("employmentType"),
      locationType: text("locationType"),
      salaryRange: text("salaryRange"),
      status: text("status"),
      interviewLanguage: text("interviewLanguage"),
      description: text("description"),
      hiringManagerIds: managers,
    };
    setPending(true);
    setError(null);
    setFields({});
    const res = role
      ? await api<{ role: RoleDetailView }>(`/workspaces/${workspaceId}/roles/${role.id}`, {
          method: "PATCH",
          body,
        })
      : await api<{ role: RoleDetailView }>(`/workspaces/${workspaceId}/roles`, {
          method: "POST",
          body,
        });
    setPending(false);
    if (!res.ok) {
      const f = fieldErrors(res.error.details);
      setFields(f);
      setError(Object.keys(f).length ? t("checkFields") : res.error.message);
      return;
    }
    onClose();
    if (role) router.refresh();
    else router.push(`${base}/roles/${res.data.role.id}`);
  }

  const formId = role ? `role-form-${role.id}` : "role-form-new";
  const detailsFilled =
    [
      initial.team,
      initial.seniority,
      initial.employmentType,
      initial.locationType,
      initial.salaryRange,
    ].filter(Boolean).length + initial.hiringManagerIds.length;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title={role ? t("edit") : t("new")}
      description={t("intro")}
      footer={
        <>
          <SecondaryButton onClick={onClose}>{c("cancel")}</SecondaryButton>
          <PrimaryButton type="submit" form={formId} disabled={pending}>
            {pending ? c("saving") : role ? t("saveChanges") : t("create")}
          </PrimaryButton>
        </>
      }
    >
      <form id={formId} onSubmit={onSubmit} className="grid gap-4 sm:grid-cols-2" noValidate>
        {error ? (
          <div className="sm:col-span-2">
            <FormError>{error}</FormError>
          </div>
        ) : null}
        <TextInput
          name="title"
          label={t("jobTitle")}
          required
          defaultValue={initial.title}
          error={fields.title}
          className="sm:col-span-2"
        />
        <TextArea
          name="description"
          label={t("description")}
          hint={t("descriptionHint")}
          placeholder={t("descriptionPlaceholder")}
          defaultValue={initial.description}
          error={fields.description}
          rows={6}
          className="sm:col-span-2"
        />
        <SelectInput
          name="interviewLanguage"
          label={t("language")}
          hint={t("languageHint")}
          defaultValue={initial.interviewLanguage}
          error={fields.interviewLanguage}
        >
          {INTERVIEW_LANGUAGES.map((l) => (
            <option key={l} value={l}>
              {LANGUAGE_NAMES[l].english}
              {l === "en" ? "" : ` · ${LANGUAGE_NAMES[l].native}`}
            </option>
          ))}
        </SelectInput>
        <details
          className="group rounded-2xl border border-line bg-white/60 sm:col-span-2"
          open={Object.keys(fields).some((k) => DETAIL_FIELDS.has(k)) || undefined}
        >
          <summary className="flex cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 text-[13px] font-medium">
            <span>
              {t("moreDetails")}
              <span className="ms-2 font-normal text-subtle">
                {detailsFilled ? t("detailsFilled", { n: detailsFilled }) : t("moreDetailsHint")}
              </span>
            </span>
            <span aria-hidden className="text-subtle transition-transform group-open:rotate-180">
              ▾
            </span>
          </summary>
          <div className="grid gap-4 border-t border-line px-4 py-4 sm:grid-cols-2">
            <TextInput
              name="team"
              label={t("team")}
              defaultValue={initial.team ?? ""}
              placeholder={t("teamPlaceholder")}
            />
            <TextInput
              name="seniority"
              label={t("seniority")}
              defaultValue={initial.seniority ?? ""}
              placeholder={t("seniorityPlaceholder")}
            />
            <TextInput
              name="employmentType"
              label={t("employment")}
              defaultValue={initial.employmentType ?? ""}
              placeholder={t("employmentPlaceholder")}
            />
            <TextInput
              name="locationType"
              label={t("location")}
              defaultValue={initial.locationType ?? ""}
              placeholder={t("locationPlaceholder")}
            />
            <TextInput
              name="salaryRange"
              label={t("salary")}
              defaultValue={initial.salaryRange ?? ""}
              placeholder="€60k – €75k"
            />
            <SelectInput name="status" label={t("status")} defaultValue={initial.status}>
              {JOB_ROLE_STATUSES.map((s) => (
                <option key={s} value={s}>
                  {tr(`tab.${s}`)}
                </option>
              ))}
            </SelectInput>
            <fieldset className="sm:col-span-2">
              <legend className="text-[12.5px] font-medium">{t("hiringManagers")}</legend>
              {hiringManagers.length ? (
                <div className="mt-2 flex flex-wrap gap-2">
                  {hiringManagers.map((m) => {
                    const on = managers.includes(m.userId);
                    return (
                      <label
                        key={m.userId}
                        className={cx(
                          "flex cursor-pointer items-center gap-2 rounded-full border px-3 py-1.5 text-[13px] transition-colors",
                          on ? "border-ink bg-ink text-white" : "border-line bg-white text-muted",
                        )}
                      >
                        <input
                          type="checkbox"
                          className="sr-only"
                          checked={on}
                          onChange={() =>
                            setManagers((list) =>
                              on ? list.filter((id) => id !== m.userId) : [...list, m.userId],
                            )
                          }
                        />
                        {m.name}
                      </label>
                    );
                  })}
                </div>
              ) : (
                <p className="mt-1.5 text-[12px] text-subtle">{t("noHm")}</p>
              )}
              <p className="mt-2 text-[12px] text-subtle">{t("hmHint")}</p>
            </fieldset>
          </div>
        </details>
      </form>
    </Dialog>
  );
}

/** "Edit role" on the role page. */
export function EditRoleButton(props: {
  workspaceId: string;
  base: string;
  hiringManagers: PersonView[];
  role: RoleDetailView;
}) {
  const t = useTranslations("roleForm");
  const [open, setOpen] = useState(false);
  return (
    <>
      <SecondaryButton onClick={() => setOpen(true)}>{t("edit")}</SecondaryButton>
      <RoleFormDialog {...props} open={open} onClose={() => setOpen(false)} />
    </>
  );
}

/** The "New role" button and its dialog. */
export function NewRoleButton(props: {
  workspaceId: string;
  base: string;
  hiringManagers: PersonView[];
  className?: string;
}) {
  const t = useTranslations("roleForm");
  const [open, setOpen] = useState(false);
  return (
    <>
      <PrimaryButton onClick={() => setOpen(true)} className={props.className}>
        {t("new")}
      </PrimaryButton>
      <RoleFormDialog {...props} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
