"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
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
      setError("Too many requests. Wait a minute and try again.");
      return;
    }
    // Same message whether or not the account exists (no account enumeration).
    setSent(true);
  }

  if (sent) {
    return (
      <Card
        title="Check your email"
        lead="If an account exists for that address, we've sent a link to reset the password."
      >
        <p className="text-sm text-muted">The link expires in 1 hour.</p>
        <Link
          href="/sign-in"
          className="mt-6 inline-block text-sm font-medium text-accent hover:underline"
        >
          Back to sign in
        </Link>
      </Card>
    );
  }

  return (
    <Card
      title="Reset your password"
      lead="Enter your email and we'll send you a link to choose a new password."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <Field id="email" name="email" type="email" label="Email" autoComplete="email" required />
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? "Sending…" : "Send reset link"}
        </Button>
      </form>
      <Link href="/sign-in" className="mt-6 inline-block text-sm text-muted hover:text-ink">
        ← Back to sign in
      </Link>
    </Card>
  );
}

export function ResetPasswordForm({ token, invalid }: { token: string | null; invalid: boolean }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  if (!token || invalid) {
    return (
      <Card
        title="This link has expired"
        lead="Password reset links work once and expire after 1 hour."
      >
        <Link href="/forgot-password" className="text-sm font-medium text-accent hover:underline">
          Request a new link
        </Link>
      </Card>
    );
  }

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const newPassword = String(form.get("password") ?? "");
    if (newPassword.length < MIN_PASSWORD) {
      setError(`Use at least ${MIN_PASSWORD} characters.`);
      return;
    }
    if (newPassword !== String(form.get("confirm") ?? "")) {
      setError("The passwords don't match.");
      return;
    }
    setPending(true);
    setError(null);
    const res = await authClient.resetPassword({ newPassword, token: token! });
    setPending(false);
    if (res.error) {
      setError("This link is no longer valid. Request a new one.");
      return;
    }
    router.replace("/sign-in?reset=1");
  }

  return (
    <Card
      title="Choose a new password"
      lead="You'll be signed out on all devices and can sign in with the new password."
    >
      <form onSubmit={onSubmit} className="space-y-4">
        <Field
          id="password"
          name="password"
          type="password"
          label="New password"
          autoComplete="new-password"
          minLength={MIN_PASSWORD}
          maxLength={128}
          hint={`At least ${MIN_PASSWORD} characters.`}
          required
        />
        <Field
          id="confirm"
          name="confirm"
          type="password"
          label="Confirm new password"
          autoComplete="new-password"
          required
        />
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? "Saving…" : "Save new password"}
        </Button>
      </form>
    </Card>
  );
}
