import { DesktopSignInQuery } from "@ii/validation";
import type { Metadata } from "next";
import { LogoMark } from "@/components/logo";
import { OpenDesktopApp } from "@/components/desktop/open-desktop-app";
import { requireUser } from "@/server/auth/session";
import { getDb } from "@/server/db";
import { createDesktopCode } from "@/server/services/desktop-auth";

export const metadata: Metadata = { title: "Sign in to the desktop app", robots: { index: false } };
export const dynamic = "force-dynamic";

/**
 * Desktop sign-in, step 1 (spec 06 D1, Req 1.1): the app opened this page in the system browser
 * with a PKCE S256 challenge and a `state`. Once the user is signed in here, a one-time code
 * (60 s, stored as a hash) goes back to the app through `kiviro://auth`. The app never shows a
 * password field of its own.
 */
export default async function DesktopSignInPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const raw = await searchParams;
  const parsed = DesktopSignInQuery.safeParse({ challenge: raw.challenge, state: raw.state });
  const shell = (body: React.ReactNode) => (
    <main id="main" className="flex min-h-dvh items-center justify-center bg-canvas px-4">
      <div className="w-full max-w-md rounded-[24px] border border-white/90 bg-white/70 p-8 text-center backdrop-blur-xl">
        <LogoMark className="mx-auto h-10 w-10" />
        {body}
      </div>
    </main>
  );
  if (!parsed.success)
    return shell(
      <>
        <h1 className="mt-4 text-[22px] font-medium tracking-[-0.02em]">
          This sign-in link isn't valid
        </h1>
        <p className="mt-2 text-[14px] text-muted">
          Start signing in again from the Kiviro desktop app.
        </p>
      </>,
    );
  const { challenge, state } = parsed.data;
  const user = await requireUser(`/desktop/sign-in?challenge=${challenge}&state=${state}`);
  const code = await createDesktopCode(getDb(), user.id, challenge);
  const href = `kiviro://auth?code=${encodeURIComponent(code)}&state=${encodeURIComponent(state)}`;
  return shell(
    <>
      <h1 className="mt-4 text-[22px] font-medium tracking-[-0.02em]">Opening the Kiviro app…</h1>
      <p className="mt-2 text-[14px] text-muted">
        Signed in as {user.email}. If nothing happens, open the app with the button below. The link
        works once, for one minute.
      </p>
      <OpenDesktopApp href={href} />
    </>,
  );
}
