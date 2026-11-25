import { can } from "@ii/shared";
import type { ReactNode } from "react";
import { getTranslations } from "next-intl/server";
import { PageIntro } from "@/components/app/kit";
import { SettingsTabs } from "@/components/app/settings-tabs";
import { requireWorkspace } from "@/server/auth/session";

export default async function SettingsLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ workspace: string }>;
}) {
  const { workspace: slug } = await params;
  const { workspace } = await requireWorkspace(slug);
  const t = await getTranslations("settings");
  const base = `/app/${workspace.slug}/settings`;
  const tabs = [
    { href: base, label: t("general") },
    ...(can(workspace.role, "members.read")
      ? [{ href: `${base}/members`, label: t("members") }]
      : []),
    ...(can(workspace.role, "roles.read") ? [{ href: `${base}/policy`, label: t("policy") }] : []),
    { href: `${base}/question-bank`, label: t("bank") },
    ...(can(workspace.role, "capture_settings.manage")
      ? [{ href: `${base}/recording`, label: t("recording") }]
      : []),
    ...(can(workspace.role, "audit.read") ? [{ href: `${base}/audit`, label: t("audit") }] : []),
  ];
  return (
    <div className="mx-auto grid max-w-[1180px] gap-5">
      <PageIntro
        crumbs={[{ label: t("dashboard"), href: `/app/${workspace.slug}` }, { label: t("title") }]}
        title={t("title")}
        subtitle={t("manage", { name: workspace.name })}
      />
      <SettingsTabs tabs={tabs} />
      <div>{children}</div>
    </div>
  );
}
