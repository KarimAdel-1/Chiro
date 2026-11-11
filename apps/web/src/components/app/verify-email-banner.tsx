"use client";

import { useState } from "react";
import { authClient } from "@/lib/auth-client";

/** Shown until the user confirms their email. Some actions (accepting invitations) require it. */
export function VerifyEmailBanner({ email }: { email: string }) {
  const [state, setState] = useState<"idle" | "sending" | "sent" | "error">("idle");

  async function resend() {
    setState("sending");
    const res = await authClient.sendVerificationEmail({ email, callbackURL: "/verified" });
    setState(res.error ? "error" : "sent");
  }

  return (
    <div
      role="status"
      className="border-b border-line bg-warning-soft px-4 py-2.5 text-sm text-warning sm:px-8"
    >
      <span className="font-medium">Confirm your email address.</span> We sent a link to {email}.{" "}
      {state === "sent" ? (
        <span>New link sent.</span>
      ) : state === "error" ? (
        <span>Couldn&apos;t send right now. Try again in a minute.</span>
      ) : (
        <button
          type="button"
          onClick={resend}
          disabled={state === "sending"}
          className="font-medium underline underline-offset-2 hover:no-underline disabled:opacity-60"
        >
          {state === "sending" ? "Sending…" : "Resend link"}
        </button>
      )}
    </div>
  );
}
