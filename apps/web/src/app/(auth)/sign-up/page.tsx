import type { Metadata } from "next";
import Link from "next/link";
import { getTranslations } from "next-intl/server";
import { AuthForm } from "@/components/auth/auth-form";
import { safeNextPath } from "@/lib/site";
import { getEnv } from "@/server/env";

export const metadata: Metadata = { title: "Create your account", robots: { index: false } };

export default async function SignUpPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[] }>;
}) {
  // SIGNUPS=closed (judging period): no form, just a way back to sign in.
  if (getEnv().SIGNUPS === "closed") {
    const t = await getTranslations("auth");
    return (
      <div className="rounded-[22px] border border-white/80 bg-surface-raised/90 p-6 backdrop-blur-xl sm:p-8">
        <h1 className="text-xl font-semibold tracking-tight">{t("closedTitle")}</h1>
        <p className="mt-2 text-sm text-muted">{t("closedBody")}</p>
        <Link
          href="/sign-in"
          className="mt-6 inline-flex h-10 items-center rounded-full bg-ink px-5 text-sm font-medium text-white"
        >
          {t("signIn")}
        </Link>
      </div>
    );
  }
  const { next } = await searchParams;
  return <AuthForm mode="sign-up" next={safeNextPath(typeof next === "string" ? next : null)} />;
}
