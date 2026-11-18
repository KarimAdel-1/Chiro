import { can } from "@ii/shared";
import type { ReactNode } from "react";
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
  const base = `/app/${workspace.slug}/settings`;
  const tabs = [
    { href: base, label: "General" },
    ...(can(workspace.role, "members.read") ? [{ href: `${base}/members`, label: "Members" }] : []),
    ...(can(workspace.role, "roles.read")
      ? [{ href: `${base}/policy`, label: "Assessment policy" }]
      : []),
    { href: `${base}/question-bank`, label: "Question bank" },
    ...(can(workspace.role, "capture_settings.manage")
      ? [{ href: `${base}/recording`, label: "Recording & consent" }]
      : []),
    ...(can(workspace.role, "audit.read") ? [{ href: `${base}/audit`, label: "Audit log" }] : []),
  ];
  return (
    <div className="mx-auto grid max-w-[1180px] gap-5">
      <PageIntro
        crumbs={[{ label: "Dashboard", href: `/app/${workspace.slug}` }, { label: "Settings" }]}
        title="Settings"
        subtitle={`Manage ${workspace.name}.`}
      />
      <SettingsTabs tabs={tabs} />
      <div>{children}</div>
    </div>
  );
}
