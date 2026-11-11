import { can, ROLE_LABELS } from "@ii/shared";
import type { Metadata } from "next";
import { RenameWorkspaceForm } from "@/components/app/rename-workspace-form";
import { requireWorkspace } from "@/server/auth/session";

export const metadata: Metadata = { title: "Settings" };

export default async function SettingsPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: slug } = await params;
  const { workspace } = await requireWorkspace(slug);
  const canEdit = can(workspace.role, "workspace.update");

  return (
    <div className="max-w-3xl space-y-6">
      <section className="rounded-[24px] border border-white/90 bg-white/70 backdrop-blur-xl p-6">
        <h2 className="font-semibold">General</h2>
        <div className="mt-4">
          {canEdit ? (
            <RenameWorkspaceForm workspaceId={workspace.workspaceId} name={workspace.name} />
          ) : (
            <dl className="space-y-1 text-sm">
              <dt className="text-muted">Workspace name</dt>
              <dd className="font-medium">{workspace.name}</dd>
              <dd className="pt-2 text-xs text-subtle">
                Only owners can change workspace settings.
              </dd>
            </dl>
          )}
        </div>
      </section>
      <section className="rounded-[24px] border border-white/90 bg-white/70 backdrop-blur-xl p-6">
        <h2 className="font-semibold">Your access</h2>
        <p className="mt-2 text-sm text-muted">
          You&apos;re {workspace.role === "owner" || workspace.role === "interviewer" ? "an" : "a"}{" "}
          <span className="font-medium text-ink">{ROLE_LABELS[workspace.role]}</span> in this
          workspace. Web address:{" "}
          <code className="font-mono text-xs text-ink">/app/{workspace.slug}</code>
        </p>
      </section>
    </div>
  );
}
