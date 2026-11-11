"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { authClient } from "@/lib/auth-client";
import { Alert, Button, Field } from "../ui";

type Mode = "sign-in" | "sign-up";

const MIN_PASSWORD = 12;

/** Map Better Auth error codes to plain-language messages. Never echo server internals. */
function messageFor(code: string | undefined, mode: Mode): string {
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return "That email and password don't match. Check them and try again.";
    case "USER_ALREADY_EXISTS":
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return "An account with this email already exists. Sign in instead.";
    case "PASSWORD_TOO_SHORT":
      return `Use at least ${MIN_PASSWORD} characters for your password.`;
    case "PASSWORD_TOO_LONG":
      return "That password is too long. Use at most 128 characters.";
    case "INVALID_EMAIL":
      return "Enter a valid email address.";
    default:
      return mode === "sign-in"
        ? "We couldn't sign you in. Try again in a moment."
        : "We couldn't create your account. Try again in a moment.";
  }
}

export function AuthForm({ mode, next }: { mode: Mode; next: string }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState(false);

  async function onSubmit(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const form = new FormData(e.currentTarget);
    const email = String(form.get("email") ?? "").trim();
    const password = String(form.get("password") ?? "");
    const name = String(form.get("name") ?? "").trim();

    if (mode === "sign-up" && password.length < MIN_PASSWORD) {
      setError(`Use at least ${MIN_PASSWORD} characters for your password.`);
      return;
    }

    setPending(true);
    setError(null);
    const result =
      mode === "sign-in"
        ? await authClient.signIn.email({ email, password })
        : await authClient.signUp.email({
            email,
            password,
            name,
            // Where the "confirm your email" link lands (signed in, verified).
            callbackURL: `/verified?next=${encodeURIComponent(next)}`,
          });
    if (result.error) {
      setPending(false);
      setError(
        result.error.status === 429
          ? "Too many attempts. Wait a minute and try again."
          : messageFor(result.error.code, mode),
      );
      return;
    }
    router.replace(next);
    router.refresh();
  }

  const nextQuery = next !== "/app" ? `?next=${encodeURIComponent(next)}` : "";

  return (
    <div className="rounded-[22px] border border-white/80 bg-surface-raised/90 p-6 backdrop-blur-xl sm:p-8">
      <h1 className="text-xl font-semibold tracking-tight">
        {mode === "sign-in" ? "Sign in" : "Create your account"}
      </h1>
      <p className="mt-1 text-sm text-muted">
        {mode === "sign-in"
          ? "Welcome back. Sign in to your workspace."
          : "Free during early access. No card needed."}
      </p>

      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate={false}>
        {mode === "sign-up" ? (
          <Field
            id="name"
            name="name"
            label="Full name"
            autoComplete="name"
            required
            maxLength={100}
          />
        ) : null}
        <Field
          id="email"
          name="email"
          type="email"
          label="Work email"
          autoComplete="email"
          required
        />
        <Field
          id="password"
          name="password"
          type="password"
          label="Password"
          autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
          minLength={mode === "sign-up" ? MIN_PASSWORD : undefined}
          maxLength={128}
          hint={mode === "sign-up" ? `At least ${MIN_PASSWORD} characters.` : undefined}
          required
        />
        {mode === "sign-in" ? (
          <p className="-mt-2 text-right text-sm">
            <Link href="/forgot-password" className="text-muted hover:text-ink hover:underline">
              Forgot password?
            </Link>
          </p>
        ) : null}
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? "Please wait…" : mode === "sign-in" ? "Sign in" : "Create account"}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted">
        {mode === "sign-in" ? (
          <>
            New here?{" "}
            <Link href={`/sign-up${nextQuery}`} className="font-medium text-accent hover:underline">
              Create an account
            </Link>
          </>
        ) : (
          <>
            Already have an account?{" "}
            <Link href={`/sign-in${nextQuery}`} className="font-medium text-accent hover:underline">
              Sign in
            </Link>
          </>
        )}
      </p>
    </div>
  );
}
