import type { Metadata } from "next";
import Link from "next/link";
import { CreateWorkspaceForm } from "@/components/app/create-workspace-form";
import { Logo } from "@/components/logo";
import { requireUser } from "@/server/auth/session";

export const metadata: Metadata = { title: "New workspace" };

export default async function NewWorkspacePage() {
  await requireUser("/app/new");
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="px-4 py-5 sm:px-8">
        <Logo href="/app" />
      </header>
      <main id="main" className="mx-auto w-full max-w-lg flex-1 px-4 pt-8 pb-16">
        <div className="rounded-[22px] border border-white/80 bg-surface-raised/90 p-6 backdrop-blur-xl sm:p-8">
          <h1 className="text-xl font-semibold tracking-tight">Create a workspace</h1>
          <p className="mt-1 text-sm text-muted">
            Each workspace has its own members, candidates and data.
          </p>
          <div className="mt-6">
            <CreateWorkspaceForm />
          </div>
        </div>
        <Link href="/app" className="mt-4 inline-block text-sm text-muted hover:text-ink">
          ← Back
        </Link>
      </main>
    </div>
  );
}
