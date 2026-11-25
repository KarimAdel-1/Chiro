import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { AuthForm } from "@/components/auth/auth-form";
import { Alert } from "@/components/ui";
import { safeNextPath } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("auth"))("signIn"), robots: { index: false } };
}

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; reset?: string }>;
}) {
  const { next, reset } = await searchParams;
  const t = await getTranslations("auth");
  return (
    <div className="space-y-4">
      {reset === "1" ? <Alert tone="success">{t("passwordChanged")}</Alert> : null}
      <AuthForm mode="sign-in" next={safeNextPath(typeof next === "string" ? next : null)} />
    </div>
  );
}
