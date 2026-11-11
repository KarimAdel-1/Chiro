"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/api-client";
import { Alert, Button, Field } from "../ui";

export function CreateWorkspaceForm() {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const name = String(new FormData(e.currentTarget).get("name") ?? "").trim();
    if (name.length < 2) {
      setError("Use at least 2 characters.");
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
        label="Workspace name"
        placeholder="e.g. Northwind Recruiting"
        hint="Usually your company or team name. You can change it later."
        required
        minLength={2}
        maxLength={80}
        autoFocus
      />
      {error ? <Alert>{error}</Alert> : null}
      <Button type="submit" className="w-full" disabled={pending}>
        {pending ? "Creating…" : "Create workspace"}
      </Button>
    </form>
  );
}
