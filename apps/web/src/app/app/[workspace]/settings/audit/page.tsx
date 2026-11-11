import { can } from "@ii/shared";
import type { Metadata } from "next";
import { AuditLog } from "@/components/app/audit-log";
import { PermissionDenied } from "@/components/app/permission-denied";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { listAudit } from "@/server/services/audit";

export const metadata: Metadata = { title: "Audit log" };

export default async function AuditPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: slug } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "audit.read")) return <PermissionDenied what="the audit log" />;

  const page = await withPageWorkspace(workspace, user, (scope) => listAudit(scope, { limit: 50 }));
  return (
    <div className="max-w-4xl space-y-4">
      <p className="text-sm text-muted">
        Sensitive actions in this workspace, newest first. Entries can&apos;t be edited or deleted.
      </p>
      <AuditLog
        workspaceId={workspace.workspaceId}
        initial={page.events}
        initialCursor={page.nextCursor}
      />
    </div>
  );
}
