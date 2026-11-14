"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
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
      setError(Object.keys(f).length ? "Check the highlighted fields." : res.error.message);
      return;
    }
    setOpen(false);
    router.push(`${base}/candidates/${res.data.candidate.id}`);
  }

  return (
    <>
      <PrimaryButton onClick={() => setOpen(true)}>Add candidate</PrimaryButton>
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        wide
        title="Add candidate"
        description="You can upload their CV on the next screen."
        footer={
          <>
            <SecondaryButton onClick={() => setOpen(false)}>Cancel</SecondaryButton>
            <PrimaryButton type="submit" form="add-candidate" disabled={pending}>
              {pending ? "Adding…" : "Add candidate"}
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
            label="Full name"
            required
            autoComplete="off"
            error={fields.fullName}
            className="sm:col-span-2"
          />
          <TextInput
            name="email"
            type="email"
            label="Email"
            autoComplete="off"
            error={fields.email}
          />
          <TextInput name="phone" label="Phone" autoComplete="off" error={fields.phone} />
          <TextInput name="location" label="Location" placeholder="Rotterdam, NL" />
          <TextInput name="source" label="Source" placeholder="Referral" />
          <TextInput name="availability" label="Availability" placeholder="Available in 1 month" />
          <TextInput
            name="link"
            type="url"
            label="Link"
            placeholder="https://"
            error={fields.links}
          />
          <SelectInput
            name="roleId"
            label="Apply to role"
            defaultValue={defaultRoleId ?? ""}
            className="sm:col-span-2"
          >
            <option value="">No role yet</option>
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
