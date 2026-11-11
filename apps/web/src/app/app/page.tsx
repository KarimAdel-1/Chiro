import Link from "next/link";
import { redirect } from "next/navigation";
import { CreateWorkspaceForm } from "@/components/app/create-workspace-form";
import { SignOutButton } from "@/components/app/sign-out-button";
import { VerifyEmailBanner } from "@/components/app/verify-email-banner";
import { Logo } from "@/components/logo";
import { Badge } from "@/components/ui";
import { getMyWorkspaces, requireUser } from "@/server/auth/session";

/**
 * /app entry: no workspace → onboarding; one → straight in; several → picker.
 */
export default async function AppHome() {
  const user = await requireUser();
  const workspaces = await getMyWorkspaces(user.id);
  if (workspaces.length === 1) redirect(`/app/${workspaces[0]!.slug}`);

  return (
    <div className="flex min-h-dvh flex-col">
      {user.emailVerified ? null : <VerifyEmailBanner email={user.email} />}
      <header className="flex items-center justify-between px-4 py-5 sm:px-8">
        <Logo href="/app" />
        <SignOutButton />
      </header>
      <main id="main" className="mx-auto w-full max-w-lg flex-1 px-4 pt-8 pb-16">
        {workspaces.length === 0 ? (
          <div className="rounded-[22px] border border-white/80 bg-surface-raised/90 p-6 backdrop-blur-xl sm:p-8">
            <h1 className="text-xl font-semibold tracking-tight">
              Welcome{user.name ? `, ${user.name.split(" ")[0]}` : ""}
            </h1>
            <p className="mt-1 text-sm text-muted">
              Create a workspace for your team or agency. You can invite colleagues next.
            </p>
            <div className="mt-6">
              <CreateWorkspaceForm />
            </div>
            <p className="mt-6 text-xs text-subtle">
              Joining an existing team? Open the invitation link you were sent.
            </p>
          </div>
        ) : (
          <div>
            <h1 className="text-xl font-semibold tracking-tight">Choose a workspace</h1>
            <ul className="mt-6 divide-y divide-line overflow-hidden rounded-2xl border border-line bg-surface-raised">
              {workspaces.map((w) => (
                <li key={w.workspaceId}>
                  <Link
                    href={`/app/${w.slug}`}
                    className="flex items-center justify-between px-5 py-4 hover:bg-surface"
                  >
                    <span className="font-medium">{w.name}</span>
                    <Badge>{w.role.replace("_", " ")}</Badge>
                  </Link>
                </li>
              ))}
            </ul>
            <Link
              href="/app/new"
              className="mt-4 inline-block text-sm font-medium text-accent hover:underline"
            >
              + Create another workspace
            </Link>
          </div>
        )}
      </main>
    </div>
  );
}
