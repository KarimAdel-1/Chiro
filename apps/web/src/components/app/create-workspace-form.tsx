"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import { Alert, Button, Field } from "../ui";

export function CreateWorkspaceForm() {
  const router = useRouter();
  const t = useTranslations("workspacePicker");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
    if (name.length < 2) {
      setError(t("atLeast2"));
      return;
    }
    setPending(true);
    setError(null);
    const res = await api<{ workspace: { slug: string } }>("/workspaces", {
      method: "POST",
      body: { name },
    });
    if (!res.ok) {
      setPending(false);
      setError(res.error.message);
      return;
    }
    router.push(`/app/${res.data.workspace.slug}`);
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="space-y-4">
      <Field
        id="workspace-name"
        name="name"
        label={t("name")}
        placeholder={t("namePlaceholder")}
        hint={t("nameHint")}
        required
        minLength={2}
        maxLength={80}
        autoFocus
      />
      {error ? <Alert>{error}</Alert> : null}
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? t("creating") : t("createButton")}
      </Button>
    </form>
  );
}
