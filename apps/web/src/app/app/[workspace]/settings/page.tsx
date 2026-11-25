import { can } from "@ii/shared";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { RenameWorkspaceForm } from "@/components/app/rename-workspace-form";
import { requireWorkspace } from "@/server/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings"))("title") };
}

export default async function SettingsPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: slug } = await params;
  const { workspace } = await requireWorkspace(slug);
  const canEdit = can(workspace.role, "workspace.update");
  const t = await getTranslations("settings");

  return (
    <div className="max-w-3xl space-y-6">
      <section className="rounded-[24px] border border-white/90 bg-white/70 backdrop-blur-xl p-6">
        <h2 className="font-semibold">{t("general")}</h2>
        <div className="mt-4">
          {canEdit ? (
            <RenameWorkspaceForm workspaceId={workspace.workspaceId} name={workspace.name} />
          ) : (
            <dl className="space-y-1 text-sm">
              <dt className="text-muted">{t("workspaceName")}</dt>
              <dd className="font-medium">{workspace.name}</dd>
              <dd className="pt-2 text-xs text-subtle">{t("onlyOwners")}</dd>
            </dl>
          )}
        </div>
      </section>
      <section className="rounded-[24px] border border-white/90 bg-white/70 backdrop-blur-xl p-6">
        <h2 className="font-semibold">{t("access")}</h2>
        <p className="mt-2 text-sm text-muted">
          {t.rich("youAre", {
            role: t(`role.${workspace.role}`),
            b: (c) => <span className="font-medium text-ink">{c}</span>,
          })}{" "}
          <code className="font-mono text-xs text-ink">/app/{workspace.slug}</code>
        </p>
      </section>
    </div>
  );
}
