"use client";

import { useState } from "react";
import { useLocale, useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import { describeAuditEvent } from "@/lib/audit-format";
import { Alert, Button } from "../ui";

export type AuditRow = {
  id: string;
  action: string;
  actor: { name: string | null; email: string } | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

export function AuditLog({
  workspaceId,
  initial,
  initialCursor,
}: {
  workspaceId: string;
  initial: AuditRow[];
  initialCursor: string | null;
}) {
  const t = useTranslations("audit");
  const locale = useLocale();
  const timeFmt = new Intl.DateTimeFormat(locale === "en" ? undefined : locale, {
    dateStyle: "medium",
    timeStyle: "short",
  });
  const [events, setEvents] = useState(initial);
  const [cursor, setCursor] = useState(initialCursor);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function loadMore() {
    if (!cursor) return;
    setPending(true);
    setError(null);
    const res = await api<{ events: AuditRow[]; nextCursor: string | null }>(
      `/workspaces/${workspaceId}/audit-events?cursor=${encodeURIComponent(cursor)}`,
    );
    setPending(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setEvents((prev) => [...prev, ...res.data.events]);
    setCursor(res.data.nextCursor);
  }

  if (events.length === 0) {
    return <p className="text-sm text-muted">{t("none")}</p>;
  }

  return (
    <div className="space-y-4">
      <ol className="divide-y divide-line overflow-hidden rounded-[24px] border border-white/90 bg-white/70 backdrop-blur-xl">
        {events.map((e) => (
          <li
            key={e.id}
            className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1 px-6 py-3"
          >
            <p className="text-sm">
              <span className="font-medium">
                {e.actor ? (e.actor.name ?? e.actor.email) : t("formerMember")}
              </span>{" "}
              {describeAuditEvent(e)}
            </p>
            <time dateTime={e.createdAt} className="text-xs text-subtle">
              {timeFmt.format(new Date(e.createdAt))}
            </time>
          </li>
        ))}
      </ol>
      {error ? <Alert>{error}</Alert> : null}
      {cursor ? (
        <Button variant="secondary" onClick={loadMore} disabled={pending}>
          {pending ? t("loading") : t("older")}
        </Button>
      ) : (
        <p className="text-xs text-subtle">{t("all")}</p>
      )}
    </div>
  );
}
