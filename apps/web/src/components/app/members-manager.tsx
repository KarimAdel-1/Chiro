"use client";

import { ROLES, type Role } from "@ii/shared";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useLocale, useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import { Alert, Badge, Button, Field } from "../ui";

export type MemberRow = {
  membershipId: string;
  email: string;
  name: string | null;
  role: Role;
  joinedAt: string;
  isYou: boolean;
};

export type InvitationRow = {
  id: string;
  email: string;
  role: Role;
  invitedBy: { name: string | null; email: string } | null;
  expiresAt: string;
};

type Props = {
  workspaceId: string;
  members: MemberRow[];
  invitations: InvitationRow[] | null;
  can: { invite: boolean; updateRole: boolean; remove: boolean; revoke: boolean };
};

const dateFmtFor = (locale: string) =>
  new Intl.DateTimeFormat(locale === "en" ? undefined : locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

const selectClass =
  "h-9 rounded-lg border border-line bg-surface-raised px-2 text-sm text-ink focus:border-accent focus:outline-none focus:ring-2 focus:ring-accent/30";

export function MembersManager({ workspaceId, members, invitations, can }: Props) {
  const router = useRouter();
  const t = useTranslations("members");
  const ts = useTranslations("settings");
  const c = useTranslations("common");
  const dateFmt = dateFmtFor(useLocale());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [confirmRemove, setConfirmRemove] = useState<string | null>(null);
  const base = `/workspaces/${workspaceId}`;

  async function run(key: string, fn: () => Promise<{ ok: boolean; error?: { message: string } }>) {
    setBusy(key);
    setError(null);
    const res = await fn();
    setBusy(null);
    if (!res.ok) setError(res.error?.message ?? t("error"));
    else router.refresh();
    return res.ok;
  }

  return (
    <div className="space-y-6">
      {can.invite ? <InviteForm workspaceId={workspaceId} onDone={() => router.refresh()} /> : null}

      {error ? <Alert>{error}</Alert> : null}

      <section className="overflow-hidden rounded-[24px] border border-white/90 bg-white/70 backdrop-blur-xl">
        <h2 className="border-b border-line px-6 py-4 font-semibold">
          {t("title")} <span className="font-normal text-subtle">({members.length})</span>
        </h2>
        <ul className="divide-y divide-line">
          {members.map((m) => (
            <li
              key={m.membershipId}
              className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 py-3"
            >
              <div className="min-w-0 flex-1">
                <p className="flex items-center gap-2 truncate text-sm font-medium">
                  {m.name ?? m.email}
                  {m.isYou ? <Badge tone="accent">{t("you")}</Badge> : null}
                </p>
                <p className="truncate text-xs text-subtle">
                  {m.email} · {t("joined", { date: dateFmt.format(new Date(m.joinedAt)) })}
                </p>
              </div>
              {can.updateRole ? (
                <label className="flex items-center gap-2">
                  <span className="sr-only">{t("roleFor", { name: m.name ?? m.email })}</span>
                  <select
                    className={selectClass}
                    value={m.role}
                    disabled={busy !== null}
                    onChange={(e) =>
                      run(`role-${m.membershipId}`, () =>
                        api(`${base}/members/${m.membershipId}`, {
                          method: "PATCH",
                          body: { role: e.target.value },
                        }),
                      )
                    }
                  >
                    {ROLES.map((r) => (
                      <option key={r} value={r}>
                        {ts(`role.${r}`)}
                      </option>
                    ))}
                  </select>
                </label>
              ) : (
                <Badge>{ts(`role.${m.role}`)}</Badge>
              )}
              {can.remove ? (
                confirmRemove === m.membershipId ? (
                  <span className="flex items-center gap-2">
                    <Button
                      size="sm"
                      variant="danger"
                      disabled={busy !== null}
                      onClick={async () => {
                        await run(`remove-${m.membershipId}`, () =>
                          api(`${base}/members/${m.membershipId}`, { method: "DELETE" }),
                        );
                        setConfirmRemove(null);
                      }}
                    >
                      {m.isYou ? t("leave") : t("remove")}
                    </Button>
                    <Button size="sm" variant="ghost" onClick={() => setConfirmRemove(null)}>
                      {c("cancel")}
                    </Button>
                  </span>
                ) : (
                  <Button
                    size="sm"
                    variant="ghost"
                    onClick={() => setConfirmRemove(m.membershipId)}
                  >
                    {m.isYou ? t("leave") : t("remove")}
                  </Button>
                )
              ) : null}
            </li>
          ))}
        </ul>
      </section>

      {invitations ? (
        <section className="overflow-hidden rounded-[24px] border border-white/90 bg-white/70 backdrop-blur-xl">
          <h2 className="border-b border-line px-6 py-4 font-semibold">
            {t("pending")} <span className="font-normal text-subtle">({invitations.length})</span>
          </h2>
          {invitations.length === 0 ? (
            <p className="px-6 py-6 text-sm text-muted">{t("noPending")}</p>
          ) : (
            <ul className="divide-y divide-line">
              {invitations.map((inv) => (
                <li key={inv.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-6 py-3">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-medium">{inv.email}</p>
                    <p className="truncate text-xs text-subtle">
                      {t("invitedBy", {
                        name: inv.invitedBy?.name ?? inv.invitedBy?.email ?? t("formerMember"),
                        date: dateFmt.format(new Date(inv.expiresAt)),
                      })}
                    </p>
                  </div>
                  <Badge>{ts(`role.${inv.role}`)}</Badge>
                  {can.revoke ? (
                    <Button
                      size="sm"
                      variant="ghost"
                      disabled={busy !== null}
                      onClick={() =>
                        run(`revoke-${inv.id}`, () =>
                          api(`${base}/invitations/${inv.id}`, { method: "DELETE" }),
                        )
                      }
                    >
                      {t("revoke")}
                    </Button>
                  ) : null}
                </li>
              ))}
            </ul>
          )}
        </section>
      ) : null}
    </div>
  );
}

function InviteForm({ workspaceId, onDone }: { workspaceId: string; onDone: () => void }) {
  const t = useTranslations("members");
  const ts = useTranslations("settings");
  const [role, setRole] = useState<Role>("interviewer");
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [result, setResult] = useState<{ email: string; url: string } | null>(null);
  const [copied, setCopied] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = e.currentTarget;
    const email = String(new FormData(form).get("email") ?? "").trim();
    setPending(true);
    setError(null);
    setCopied(false);
    const res = await api<{ invitation: { email: string }; inviteUrl: string }>(
      `/workspaces/${workspaceId}/invitations`,
      { method: "POST", body: { email, role } },
    );
    setPending(false);
    if (!res.ok) {
      setError(res.error.message);
      return;
    }
    setResult({ email: res.data.invitation.email, url: res.data.inviteUrl });
    form.reset();
    onDone();
  }

  return (
    <section className="rounded-[24px] border border-white/90 bg-white/70 backdrop-blur-xl p-6">
      <h2 className="font-semibold">{t("invite")}</h2>
      <p className="mt-1 text-sm text-muted">{t("inviteHint")}</p>
      <form
        onSubmit={onSubmit}
        className="mt-4 grid gap-4 sm:grid-cols-[1fr_200px_auto] sm:items-end"
      >
        <Field
          id="invite-email"
          name="email"
          type="email"
          label={t("email")}
          placeholder={t("emailPlaceholder")}
          required
        />
        <div className="space-y-1.5">
          <label htmlFor="invite-role" className="block text-sm font-medium">
            {t("role")}
          </label>
          <select
            id="invite-role"
            className={`${selectClass} h-10 w-full`}
            value={role}
            onChange={(e) => setRole(e.target.value as Role)}
          >
            {ROLES.map((r) => (
              <option key={r} value={r}>
                {ts(`role.${r}`)}
              </option>
            ))}
          </select>
        </div>
        <Button type="submit" disabled={pending} className="h-10">
          {pending ? t("inviting") : t("send")}
        </Button>
      </form>
      <p className="mt-2 text-xs text-subtle">{ts(`roleDesc.${role}`)}</p>
      {error ? (
        <div className="mt-4">
          <Alert>{error}</Alert>
        </div>
      ) : null}
      {result ? (
        <div className="mt-4 rounded-xl border border-line bg-surface p-4">
          <p className="text-sm">
            {t.rich("sent", {
              email: result.email,
              b: (c) => <span className="font-medium">{c}</span>,
            })}
          </p>
          <div className="mt-3 flex gap-2">
            <input
              readOnly
              value={result.url}
              aria-label={t("link")}
              className="h-9 min-w-0 flex-1 rounded-lg border border-line bg-surface-raised px-3 font-mono text-xs"
              onFocus={(e) => e.currentTarget.select()}
            />
            <Button
              size="sm"
              variant="secondary"
              className="h-9"
              onClick={async () => {
                await navigator.clipboard.writeText(result.url);
                setCopied(true);
              }}
            >
              {copied ? t("copied") : t("copy")}
            </Button>
          </div>
        </div>
      ) : null}
    </section>
  );
}
