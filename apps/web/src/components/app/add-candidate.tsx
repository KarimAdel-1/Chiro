"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import type { CandidateDetailView } from "@/lib/views/candidates";
import {
  Dialog,
  fieldErrors,
  FormError,
  PrimaryButton,
  SecondaryButton,
  SelectInput,
  TextInput,
} from "./forms";

/**
 * Add a candidate, optionally applying them to a role (Req 6.1–6.2). Only the fields the
 * workflow needs: no demographic fields. Opens the new profile, where the CV is uploaded.
 */
export function AddCandidateButton({
  workspaceId,
  base,
  roles,
  defaultRoleId,
}: {
  workspaceId: string;
  base: string;
  roles: { id: string; title: string }[];
  defaultRoleId?: string;
}) {
  const t = useTranslations("addCandidate");
  const c = useTranslations("common");
  const router = useRouter();
  const [open, setOpen] = useState(false);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [fields, setFields] = useState<Record<string, string>>({});

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const data = new FormData(e.currentTarget);
    const text = (k: string) => String(data.get(k) ?? "").trim();
    const link = text("link");
    const roleId = text("roleId");
    setPending(true);
    setError(null);
    setFields({});
    const res = await api<{ candidate: CandidateDetailView }>(
      `/workspaces/${workspaceId}/candidates`,
      {
        method: "POST",
        body: {
          fullName: text("fullName"),
          email: text("email"),
          phone: text("phone"),
          location: text("location"),
          source: text("source"),
          availability: text("availability"),
          links: link ? [link] : [],
          ...(roleId ? { roleId } : {}),
        },
      },
    );
    setPending(false);
    if (!res.ok) {
      const f = fieldErrors(res.error.details);
      setFields(f);
      setError(Object.keys(f).length ? t("checkFields") : res.error.message);
      return;
    }
    setOpen(false);
    router.push(`${base}/candidates/${res.data.candidate.id}`);
  }

  return (
    <>
      <PrimaryButton onClick={() => setOpen(true)}>{t("add")}</PrimaryButton>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        wide
        title={t("add")}
        description={t("description")}
        footer={
          <>
            <SecondaryButton onClick={() => setOpen(false)}>{c("cancel")}</SecondaryButton>
            <PrimaryButton type="submit" form="add-candidate" disabled={pending}>
              {pending ? t("adding") : t("add")}
            </PrimaryButton>
          </>
        }
      >
        <form
          id="add-candidate"
          onSubmit={onSubmit}
          noValidate
          className="grid gap-4 sm:grid-cols-2"
        >
          {error ? (
            <div className="sm:col-span-2">
              <FormError>{error}</FormError>
            </div>
          ) : null}
          <TextInput
            name="fullName"
            label={t("fullName")}
            required
            autoComplete="off"
            error={fields.fullName}
            className="sm:col-span-2"
          />
          <TextInput
            name="email"
            type="email"
            label={t("email")}
            autoComplete="off"
            error={fields.email}
          />
          <TextInput name="phone" label={t("phone")} autoComplete="off" error={fields.phone} />
          <TextInput name="location" label={t("location")} placeholder={t("locationPlaceholder")} />
          <TextInput name="source" label={t("source")} placeholder={t("sourcePlaceholder")} />
          <TextInput
            name="availability"
            label={t("availability")}
            placeholder={t("availabilityPlaceholder")}
          />
          <TextInput
            name="link"
            type="url"
            label={t("link")}
            placeholder="https://"
            error={fields.links}
          />
          <SelectInput
            name="roleId"
            label={t("applyTo")}
            defaultValue={defaultRoleId ?? ""}
            className="sm:col-span-2"
          >
            <option value="">{t("noRole")}</option>
            {roles.map((r) => (
              <option key={r.id} value={r.id}>
                {r.title}
              </option>
            ))}
          </SelectInput>
        </form>
      </Dialog>
    </>
  );
}
