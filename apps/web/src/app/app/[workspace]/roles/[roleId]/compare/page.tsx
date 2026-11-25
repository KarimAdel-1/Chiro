import { can, isDomainError } from "@ii/shared";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { ComparisonGrid } from "@/components/app/comparison-grid";
import { Panel } from "@/components/app/kit";
import { PermissionDenied } from "@/components/app/permission-denied";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { getComparisonView } from "@/server/services/comparison";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("compare"))("metaTitle") };
}

const UUID = /^[0-9a-f-]{36}$/i;

/** Compare 2–5 candidates of a role on their confirmed ratings (spec 03 task 6.4, D14). */
export default async function ComparePage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string; roleId: string }>;
  searchParams: Promise<{ apps?: string }>;
}) {
  const { workspace: slug, roleId } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "candidates.read")) return <PermissionDenied what="candidates" />;
  const t = await getTranslations("compare");
  const apps = ((await searchParams).apps ?? "").split(",").filter(Boolean);
  if (!UUID.test(roleId) || apps.length < 2 || apps.length > 5 || !apps.every((a) => UUID.test(a)))
    return <Panel className="mx-auto max-w-[1180px] p-6 text-[14px] text-muted">{t("pick")}</Panel>;
  const view = await withPageWorkspace(workspace, user, (scope) =>
    getComparisonView(scope, workspace.role, roleId, apps),
  ).catch((err: unknown) => {
    if (isDomainError(err) && err.code === "NOT_FOUND") notFound();
    if (isDomainError(err) && err.code === "VALIDATION") return null;
    throw err;
  });
  if (!view)
    return (
      <Panel className="mx-auto max-w-[1180px] p-6 text-[14px] text-muted">{t("needsScore")}</Panel>
    );
  return (
    <ComparisonGrid workspaceId={workspace.workspaceId} base={`/app/${slug}`} initial={view} />
  );
}
