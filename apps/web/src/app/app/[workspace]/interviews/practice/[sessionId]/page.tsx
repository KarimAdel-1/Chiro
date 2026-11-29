import { listCompetencies, listRequirements } from "@ii/database";
import { can, isDomainError } from "@ii/shared";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { PageIntro } from "@/components/app/kit";
import { PermissionDenied } from "@/components/app/permission-denied";
import { PracticeLive } from "@/components/practice/practice-live";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { realtimeUrl } from "@/server/realtime-url";
import { getPracticeSessionView, requireOwnPractice } from "@/server/services/practice";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("practice"))("title") };
}
export const dynamic = "force-dynamic";

/** One practice interview (spec 06 Req 31–33): only the user who started it can open it. */
export default async function PracticeSessionPage({
  params,
}: {
  params: Promise<{ workspace: string; sessionId: string }>;
}) {
  const { workspace: slug, sessionId } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  const t = await getTranslations("practice");
  if (!can(workspace.role, "practice.run")) return <PermissionDenied what="practice interviews" />;
  const data = await withPageWorkspace(workspace, user, async (scope) => {
    const view = await getPracticeSessionView(scope, sessionId);
    const session = await requireOwnPractice(scope, sessionId);
    const reqs = await listRequirements(scope, view.roleId);
    const comps = session.practiceRubricVersionId
      ? await listCompetencies(scope, [session.practiceRubricVersionId])
      : [];
    return {
      view,
      targets: [
        ...reqs
          .map((r) => ({
            id: r.id,
            label: r.text,
            must: r.priority === "must",
            type: "requirement" as const,
          }))
          .sort((a, b) => Number(b.must) - Number(a.must)),
        ...comps.map((c) => ({
          id: c.id,
          label: c.name,
          must: false,
          type: "competency" as const,
        })),
      ],
    };
  }).catch((e: unknown) => {
    if (isDomainError(e) && e.code === "NOT_FOUND") notFound();
    throw e;
  });
  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        crumbs={[
          { label: t("interviews"), href: `/app/${slug}/interviews` },
          { label: t("title"), href: `/app/${slug}/interviews/practice` },
          { label: data.view.persona.name },
        ]}
        title={t("title")}
        subtitle={`${data.view.roleTitle} · ${t("noReal")}`}
        compact
      />
      <PracticeLive
        workspaceId={workspace.workspaceId}
        slug={slug}
        realtimeUrl={realtimeUrl()}
        initial={data.view}
        targets={data.targets}
        you={user.name || t("you")}
      />
    </div>
  );
}
