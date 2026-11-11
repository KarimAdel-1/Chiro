import type { Metadata } from "next";
import { ResetPasswordForm } from "@/components/auth/password-reset-forms";

export const metadata: Metadata = { title: "Choose a new password", robots: { index: false } };

/** Better Auth redirects here with ?token=… (valid) or ?error=INVALID_TOKEN. */
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string | string[]; error?: string | string[] }>;
}) {
  const { token, error } = await searchParams;
  return (
    <ResetPasswordForm token={typeof token === "string" ? token : null} invalid={Boolean(error)} />
  );
}
