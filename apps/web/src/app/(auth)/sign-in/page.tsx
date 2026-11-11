import type { Metadata } from "next";
import { AuthForm } from "@/components/auth/auth-form";
import { Alert } from "@/components/ui";
import { safeNextPath } from "@/lib/site";

export const metadata: Metadata = { title: "Sign in", robots: { index: false } };

export default async function SignInPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string | string[]; reset?: string }>;
}) {
  const { next, reset } = await searchParams;
  return (
    <div className="space-y-4">
      {reset === "1" ? (
        <Alert tone="success">Your password was changed. Sign in with the new one.</Alert>
      ) : null}
      <AuthForm mode="sign-in" next={safeNextPath(typeof next === "string" ? next : null)} />
    </div>
  );
}
