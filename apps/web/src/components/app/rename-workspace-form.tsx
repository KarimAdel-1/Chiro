"use client";

import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { api } from "@/lib/api-client";
import { Alert, Button, Field } from "../ui";

export function RenameWorkspaceForm({ workspaceId, name }: { workspaceId: string; name: string }) {
  const router = useRouter();
  const [status, setStatus] = useState<{ tone: "success" | "danger"; text: string } | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const next = String(new FormData(e.currentTarget).get("name") ?? "").trim();
    setPending(true);
    setStatus(null);
    const res = await api(`/workspaces/${workspaceId}`, { method: "PATCH", body: { name: next } });
    setPending(false);
    if (!res.ok) {
      setStatus({ tone: "danger", text: res.error.message });
      return;
    }
    setStatus({ tone: "success", text: "Saved." });
    router.refresh();
  }

  return (
    <form onSubmit={onSubmit} className="max-w-md space-y-4">
      <Field
        id="ws-name"
        name="name"
        label="Workspace name"
        defaultValue={name}
        required
        minLength={2}
        maxLength={80}
      />
      {status ? <Alert tone={status.tone}>{status.text}</Alert> : null}
      <Button type="submit" disabled={pending}>
        {pending ? "Saving…" : "Save"}
      </Button>
    </form>
  );
}
