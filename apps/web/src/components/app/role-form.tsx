"use client";

import { INTERVIEW_LANGUAGES, JOB_ROLE_STATUSES, LANGUAGE_NAMES } from "@ii/shared";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/api-client";
import { STATUS_LABEL, type PersonView, type RoleDetailView } from "@/lib/views/roles";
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
  status: "draft",
  interviewLanguage: "en",
  description: "",
  hiringManagerIds: [],
};

/**
 * Create or edit a job role (Req 2.1). Creating goes to the new role's page; editing refreshes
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
      setError(Object.keys(f).length ? "Check the highlighted fields." : res.error.message);
      return;
    }
    onClose();
    if (role) router.refresh();
    else router.push(`${base}/roles/${res.data.role.id}`);
  }

  const formId = role ? `role-form-${role.id}` : "role-form-new";
  return (
    <Dialog
      open={open}
      onClose={onClose}
      wide
      title={role ? "Edit role" : "New role"}
      description="Candidates, rubrics and interviews hang off the role."
      footer={
        <>
          <SecondaryButton onClick={onClose}>Cancel</SecondaryButton>
          <PrimaryButton type="submit" form={formId} disabled={pending}>
            {pending ? "Saving…" : role ? "Save changes" : "Create role"}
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
          label="Job title"
          required
          defaultValue={initial.title}
          error={fields.title}
          className="sm:col-span-2"
        />
        <TextInput
          name="team"
          label="Team"
          defaultValue={initial.team ?? ""}
          placeholder="Engineering"
        />
        <TextInput
          name="seniority"
          label="Seniority"
          defaultValue={initial.seniority ?? ""}
          placeholder="Senior"
        />
        <TextInput
          name="employmentType"
          label="Employment type"
          defaultValue={initial.employmentType ?? ""}
          placeholder="Full time"
        />
        <TextInput
          name="locationType"
          label="Work location"
          defaultValue={initial.locationType ?? ""}
          placeholder="Hybrid"
        />
        <TextInput
          name="salaryRange"
          label="Salary range"
          defaultValue={initial.salaryRange ?? ""}
          placeholder="€60k – €75k"
        />
        <SelectInput name="status" label="Status" defaultValue={initial.status}>
          {JOB_ROLE_STATUSES.map((s) => (
            <option key={s} value={s}>
              {STATUS_LABEL[s]}
            </option>
          ))}
        </SelectInput>
        <SelectInput
          name="interviewLanguage"
          label="Interview language"
          hint="Kiviro writes plans, live suggestions and reports in this language."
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
        <TextArea
          name="description"
          label="Job description"
          defaultValue={initial.description}
          error={fields.description}
          rows={6}
          className="sm:col-span-2"
        />
        <fieldset className="sm:col-span-2">
          <legend className="text-[12.5px] font-medium">Hiring managers</legend>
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
            <p className="mt-1.5 text-[12px] text-subtle">
              No members have the hiring manager role yet. Invite one in Settings.
            </p>
          )}
          <p className="mt-2 text-[12px] text-subtle">
            Hiring managers see only the roles they are assigned to.
          </p>
        </fieldset>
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
  const [open, setOpen] = useState(false);
  return (
    <>
      <SecondaryButton onClick={() => setOpen(true)}>Edit role</SecondaryButton>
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
  const [open, setOpen] = useState(false);
  return (
    <>
      <PrimaryButton onClick={() => setOpen(true)} className={props.className}>
        New role
      </PrimaryButton>
      <RoleFormDialog {...props} open={open} onClose={() => setOpen(false)} />
    </>
  );
}
