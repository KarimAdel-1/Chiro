"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, type FormEvent } from "react";
import { useTranslations } from "next-intl";
import { authClient } from "@/lib/auth-client";
import { Alert, Button, Field } from "../ui";

type Mode = "sign-in" | "sign-up";

const MIN_PASSWORD = 12;

/** Map Better Auth error codes to plain-language messages. Never echo server internals. */
function messageFor(
  code: string | undefined,
  mode: Mode,
  t: ReturnType<typeof useTranslations>,
): string {
  switch (code) {
    case "INVALID_EMAIL_OR_PASSWORD":
      return t("error.wrong");
    case "USER_ALREADY_EXISTS":
    case "USER_ALREADY_EXISTS_USE_ANOTHER_EMAIL":
      return t("error.exists");
    case "PASSWORD_TOO_SHORT":
      return t("error.short", { n: MIN_PASSWORD });
    case "PASSWORD_TOO_LONG":
      return t("error.long");
    case "INVALID_EMAIL":
      return t("error.email");
    default:
      return mode === "sign-in" ? t("error.signIn") : t("error.signUp");
  }
}

export function AuthForm({ mode, next }: { mode: Mode; next: string }) {
  const t = useTranslations("auth");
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
      setError(t("error.short", { n: MIN_PASSWORD }));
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
        result.error.status === 429 ? t("error.tooMany") : messageFor(result.error.code, mode, t),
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
        {mode === "sign-in" ? t("signIn") : t("createTitle")}
      </h1>
      <p className="mt-1 text-sm text-muted">{mode === "sign-in" ? t("welcome") : t("free")}</p>

      <form onSubmit={onSubmit} className="mt-6 space-y-4" noValidate={false}>
        {mode === "sign-up" ? (
          <Field
            id="name"
            name="name"
            label={t("fullName")}
            autoComplete="name"
            required
            maxLength={100}
          />
        ) : null}
        <Field
          id="email"
          name="email"
          type="email"
          label={t("email")}
          autoComplete="email"
          required
        />
        <Field
          id="password"
          name="password"
          type="password"
          label={t("password")}
          autoComplete={mode === "sign-in" ? "current-password" : "new-password"}
          minLength={mode === "sign-up" ? MIN_PASSWORD : undefined}
          maxLength={128}
          hint={mode === "sign-up" ? t("atLeast", { n: MIN_PASSWORD }) : undefined}
          required
        />
        {mode === "sign-in" ? (
          <p className="-mt-2 text-end text-sm">
            <Link href="/forgot-password" className="text-muted hover:text-ink hover:underline">
              {t("forgot")}
            </Link>
          </p>
        ) : null}
        {error ? <Alert>{error}</Alert> : null}
        <Button type="submit" className="w-full" disabled={pending}>
          {pending ? t("wait") : mode === "sign-in" ? t("signIn") : t("create")}
        </Button>
      </form>

      <p className="mt-6 text-center text-sm text-muted">
        {mode === "sign-in" ? (
          <>
            {t("newHere")}{" "}
            <Link href={`/sign-up${nextQuery}`} className="font-medium text-accent hover:underline">
              {t("createLink")}
            </Link>
          </>
        ) : (
          <>
            {t("haveAccount")}{" "}
            <Link href={`/sign-in${nextQuery}`} className="font-medium text-accent hover:underline">
              {t("signIn")}
            </Link>
          </>
        )}
      </p>
    </div>
  );
}
