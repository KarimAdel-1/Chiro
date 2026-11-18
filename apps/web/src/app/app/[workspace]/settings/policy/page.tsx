import { can } from "@ii/shared";
import type { Metadata } from "next";
import { PermissionDenied } from "@/components/app/permission-denied";
import { WorkspacePolicyForm } from "@/components/app/policy-editor";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { getWorkspacePolicy } from "@/server/services/policies";

export const metadata: Metadata = { title: "Assessment policy" };

/** The workspace's assessment policy (spec 03 Req 1): owners edit; recruiters when allowed. */
export default async function PolicySettingsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace: slug } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "roles.read")) return <PermissionDenied what="the assessment policy" />;
  const policy = await withPageWorkspace(workspace, user, (scope) =>
    getWorkspacePolicy(scope, workspace.role),
  );
  return <WorkspacePolicyForm workspaceId={workspace.workspaceId} initial={policy} />;
}
