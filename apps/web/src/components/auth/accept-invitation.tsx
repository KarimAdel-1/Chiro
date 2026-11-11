"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { api } from "@/lib/api-client";
import { authClient } from "@/lib/auth-client";
import { Alert, Button } from "../ui";

export function AcceptInvitation({ token, email }: { token: string; email: string }) {
  const router = useRouter();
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
        Signed in as <span className="font-medium text-ink">{email}</span>.
      </p>
      {error ? (
        <Alert>
          {error.message}
          {error.code === "EMAIL_NOT_VERIFIED" ? (
            <>
              {" "}
              {resent ? (
                "New link sent."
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
                  Resend the link
                </button>
              )}
            </>
          ) : null}
        </Alert>
      ) : null}
      <Button className="w-full" onClick={accept} disabled={pending}>
        {pending ? "Joining…" : "Accept invitation"}
      </Button>
      <button
        type="button"
        onClick={signOut}
        className="w-full text-center text-sm text-muted hover:text-ink"
      >
        Not you? Sign out
      </button>
    </div>
  );
}
