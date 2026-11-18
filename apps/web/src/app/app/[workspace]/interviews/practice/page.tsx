import { can } from "@ii/shared";
import { listMyPracticeSessions, listPersonas, listRequirements } from "@ii/database";
import type { Metadata } from "next";
import { PageIntro } from "@/components/app/kit";
import { PermissionDenied } from "@/components/app/permission-denied";
import { PracticeSetup, type PracticeRoleOption } from "@/components/practice/practice-setup";
import { PracticeHistory } from "@/components/practice/practice-history";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { listPracticeRoles, practiceAvailable, toPersonaView } from "@/server/services/practice";

export const metadata: Metadata = { title: "Practice interview" };

/**
 * Practice interview setup (spec 06 Req 30): pick a role, a simulated candidate and the weak
 * spots to include. Personas are fictional (D17); nothing here touches real candidates.
 */
export default async function PracticeSetupPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace: slug } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "practice.run")) return <PermissionDenied what="practice interviews" />;
  const { roles, mine } = await withPageWorkspace(workspace, user, async (scope) => {
    const list = await listPracticeRoles(scope, workspace.role);
    const out: PracticeRoleOption[] = [];
    for (const r of list) {
      const personas = (await listPersonas(scope, r.id)).map(toPersonaView);
      const requirements = (await listRequirements(scope, r.id))
        .filter((q) => q.priority === "must")
        .map((q) => ({ id: q.id, text: q.text }));
      out.push({ id: r.id, title: r.title, personas, requirements });
    }
    const sorted: PracticeRoleOption[] = out.sort(
      (a, b) => b.personas.length - a.personas.length || a.title.localeCompare(b.title),
    );
    // The caller's own practice sessions only (Req 33.2), to resume or reopen them.
    const mine = (await listMyPracticeSessions(scope, user.id)).map((m) => ({
      ...m,
      startedAt: m.startedAt.toISOString(),
    }));
    return { roles: sorted, mine };
  });
  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        crumbs={[
          { label: "Interviews", href: `/app/${slug}/interviews` },
          { label: "Practice interview" },
        ]}
        title="Practice interview"
        subtitle="Interview a simulated candidate with the live copilot beside you. Nothing here touches real candidates."
      />
      <PracticeSetup
        workspaceId={workspace.workspaceId}
        slug={slug}
        roles={roles}
        available={practiceAvailable()}
      />
      <PracticeHistory slug={slug} sessions={mine} />
    </div>
  );
}
