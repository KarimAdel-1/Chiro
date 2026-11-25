"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { authClient } from "@/lib/auth-client";
import { Alert, Button, Field } from "../ui";

const MIN_PASSWORD = 12;

function Card({
  title,
  lead,
  children,
}: {
  title: string;
  lead: string;
  children: React.ReactNode;
}) {
  return (
    <div className="rounded-[22px] border border-white/80 bg-surface-raised/90 p-6 backdrop-blur-xl sm:p-8">
      <h1 className="text-xl font-semibold tracking-tight">{title}</h1>
      <p className="mt-1 text-sm text-muted">{lead}</p>
      <div className="mt-6">{children}</div>
    </div>
  );
}

export function ForgotPasswordForm() {
  const t = useTranslations("reset");
  const [sent, setSent] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const email = String(new FormData(e.currentTarget).get("email") ?? "").trim();
    setPending(true);
    setError(null);
    const res = await authClient.requestPasswordReset({ email, redirectTo: "/reset-password" });
    setPending(false);
    if (res.error?.status === 429) {
      setError(t("tooMany"));
      return;
    }
    // Same message whether or not the account exists (no account enumeration).
    setSent(true);
  }

  if (sent) {
    return (
      <Card title={t("checkEmail")} lead={t("checkEmailLead")}>
        <p className="text-sm text-muted">{t("expiresHour")}</p>
        <Link
          href="/sign-in"
          className="mt-6 inline-block text-sm font-medium text-accent hover:underline"
        >
          {t("back")}
        </Link>
      </Card>
    );
  }

  return (
    <Card title={t("title")} lead={t("lead")}>
      <form onSubmit={onSubmit} className="space-y-4">
        <Field
          id="email"
          name="email"
          type="email"
          label={t("email")}
          autoComplete="email"
          required
        />
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? t("sending") : t("send")}
        </Button>
      </form>
      <Link href="/sign-in" className="mt-6 inline-block text-sm text-muted hover:text-ink">
        ← Back to sign in
      </Link>
    </Card>
  );
}

export function ResetPasswordForm({ token, invalid }: { token: string | null; invalid: boolean }) {
  const t = useTranslations("reset");
  const c = useTranslations("common");
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!token || invalid) {
    return (
      <Card title={t("expired")} lead={t("expiredLead")}>
        <Link href="/forgot-password" className="text-sm font-medium text-accent hover:underline">
          {t("requestNew")}
        </Link>
      </Card>
    );
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const newPassword = String(form.get("password") ?? "");
    if (newPassword.length < MIN_PASSWORD) {
      setError(t("atLeast", { n: MIN_PASSWORD }));
      return;
    }
    if (newPassword !== String(form.get("confirm") ?? "")) {
      setError(t("mismatch"));
      return;
    }
    setPending(true);
    setError(null);
    const res = await authClient.resetPassword({ newPassword, token: token! });
    setPending(false);
    if (res.error) {
      setError(t("noLonger"));
      return;
    }
    router.replace("/sign-in?reset=1");
  }

  return (
    <Card title={t("choose")} lead={t("chooseLead")}>
      <form onSubmit={onSubmit} className="space-y-4">
        <Field
          id="password"
          name="password"
          type="password"
          label={t("newPassword")}
          autoComplete="new-password"
          minLength={MIN_PASSWORD}
          maxLength={128}
          hint={t("atLeast", { n: MIN_PASSWORD })}
          required
        />
        <Field
          id="confirm"
          name="confirm"
          type="password"
          label={t("confirm")}
          autoComplete="new-password"
          required
        />
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? c("saving") : t("save")}
        </Button>
      </form>
    </Card>
  );
}
