import type { Metadata } from "next";
import { AcceptInvitation } from "@/components/auth/accept-invitation";
import { ButtonLink } from "@/components/ui";
import { getPageUser } from "@/server/auth/session";

export const metadata: Metadata = {
  title: "Join a workspace",
  robots: { index: false, follow: false },
  // The URL contains a one-time token: never send it to other sites as a referrer.
  referrer: "no-referrer",
};

export const dynamic = "force-dynamic";

const TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;

export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const user = await getPageUser();
  const valid = TOKEN_RE.test(token);
  const next = encodeURIComponent(`/invite/${token}`);

  return (
    <div className="rounded-[22px] border border-white/80 bg-surface-raised/90 p-6 backdrop-blur-xl sm:p-8">
      <h1 className="text-xl font-semibold tracking-tight">
        {valid ? "You've been invited" : "This invitation link isn't valid"}
      </h1>
      {!valid ? (
        <p className="mt-2 text-sm text-muted">
          Check that you copied the whole link, or ask the person who invited you for a new one.
        </p>
      ) : user ? (
        <>
          <p className="mt-1 mb-6 text-sm text-muted">
            Accept to join the workspace. The invitation must match the email you&apos;re signed in
            with.
          </p>
          <AcceptInvitation token={token} email={user.email} />
        </>
      ) : (
        <>
          <p className="mt-1 text-sm text-muted">
            Sign in, or create an account with the email address the invitation was sent to.
          </p>
          <div className="mt-6 space-y-3">
            <ButtonLink href={`/sign-up?next=${next}`} className="w-full">
              Create an account
            </ButtonLink>
            <ButtonLink href={`/sign-in?next=${next}`} variant="secondary" className="w-full">
              Sign in
            </ButtonLink>
          </div>
        </>
      )}
    </div>
  );
}
