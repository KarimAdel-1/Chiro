"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useTranslations } from "next-intl";
import { api } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";
import { Alert, Button } from "../ui";

export function AcceptInvitation({ token, email }: { token: string; email: string }) {
  const router = useRouter();
  const t = useTranslations("invite");
  const [error, setError] = useState<{ code: string; message: string } | null>(null);
  const [pending, setPending] = useState(false);
  const [resent, setResent] = useState(false);

  async function accept() {
    setPending(true);
    setError(null);
    const res = await api<{ workspace: { slug: string } }>("/invitations/accept", {
      method: "POST",
      body: { token },
    });
    if (!res.ok) {
      setPending(false);
      setError(res.error);
      return;
    }
    router.replace(`/app/${res.data.workspace.slug}`);
    router.refresh();
  }

  async function signOut() {
    await authClient.signOut();
    router.refresh();
  }

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted">
        {t.rich("signedInAs", {
          email,
          b: (c) => <span className="font-medium text-ink">{c}</span>,
        })}
      </p>
      {error ? (
        <Alert>
          {error.message}
          {error.code === "EMAIL_NOT_VERIFIED" ? (
            <>
              {" "}
              {resent ? (
                t("resent")
              ) : (
                <button
                  type="button"
                  className="font-medium underline"
                  onClick={async () => {
                    await authClient.sendVerificationEmail({
                      email,
                      callbackURL: `/verified?next=${encodeURIComponent(`/invite/${token}`)}`,
                    });
                    setResent(true);
                  }}
                >
                  {t("resend")}
                </button>
              )}
            </>
          ) : null}
        </Alert>
      ) : null}
      <Button className="w-full" onClick={accept} disabled={pending}>
        {pending ? t("joining") : t("acceptButton")}
      </Button>
      <button
        type="button"
        onClick={signOut}
        className="w-full text-center text-sm text-muted hover:text-ink"
      >
        {t("notYou")}
      </button>
    </div>
  );
}
