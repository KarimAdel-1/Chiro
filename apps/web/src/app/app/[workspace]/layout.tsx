import type { ReactNode } from "react";
import { AppShell } from "@/components/app/app-shell";
import { requireWorkspace } from "@/server/auth/session";

export default async function WorkspaceLayout({
  children,
  params,
}: {
  children: ReactNode;
  params: Promise<{ workspace: string }>;
}) {
  const { workspace: slug } = await params;
  const { user, workspace, workspaces } = await requireWorkspace(slug);
  return (
    <AppShell user={user} workspace={workspace} workspaces={workspaces}>
      {children}
    </AppShell>
  );
}
