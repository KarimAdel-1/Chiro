import { can } from "@ii/shared";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { MembersManager } from "@/components/app/members-manager";
import { PermissionDenied } from "@/components/app/permission-denied";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { listInvitations } from "@/server/services/invitations";
import { listMembersView } from "@/server/services/members";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings"))("members") };
}

export default async function MembersPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: slug } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "members.read")) return <PermissionDenied what="the member list" />;

  const permissions = {
    invite: can(workspace.role, "members.invite"),
    updateRole: can(workspace.role, "members.update_role"),
    remove: can(workspace.role, "members.remove"),
    revoke: can(workspace.role, "invitations.revoke"),
  };
  const { members, invitations } = await withPageWorkspace(workspace, user, async (scope) => ({
    members: await listMembersView(scope, user.id),
    invitations: permissions.invite ? await listInvitations(scope) : null,
  }));

  return (
    <div className="max-w-4xl">
      <MembersManager
        workspaceId={workspace.workspaceId}
        members={members}
        invitations={invitations}
        can={permissions}
      />
    </div>
  );
}
