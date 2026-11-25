import { can } from "@ii/shared";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { CaptureSettingsForm } from "@/components/app/capture-settings-form";
import { PermissionDenied } from "@/components/app/permission-denied";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { getCaptureSettingsView } from "@/server/services/live-sessions";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings"))("recording") };
}

/** Recording & consent settings (spec 06 task 18.2, Req 4): owners only. */
export default async function RecordingSettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace: slug } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "capture_settings.manage"))
    return <PermissionDenied what="recording and consent settings" />;
  const view = await withPageWorkspace(workspace, user, (scope) => getCaptureSettingsView(scope));
  return (
    <div className="max-w-3xl">
      <CaptureSettingsForm workspaceId={workspace.workspaceId} initial={view} />
    </div>
  );
}
