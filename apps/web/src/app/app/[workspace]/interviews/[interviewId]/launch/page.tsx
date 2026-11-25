import { can, isDomainError } from "@ii/shared";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { DesktopLaunch } from "@/components/app/desktop-launch";
import { PermissionDenied } from "@/components/app/permission-denied";
import { getEnv } from "@/server/env";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { getInterviewDetail } from "@/server/services/interviews";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("launch"))("metaTitle") };
}

/**
 * The launch tab (opened from "Start" in a new tab): asks the browser to open the desktop app at
 * this interview with `kiviro://interview/<id>?workspace=<id>`. The app checks access itself.
 */
export default async function LaunchPage({
  params,
}: {
  params: Promise<{ workspace: string; interviewId: string }>;
}) {
  const { workspace: slug, interviewId } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "sessions.run"))
    return <PermissionDenied what="interviews in the desktop app" />;
  if (!/^[0-9a-f-]{36}$/i.test(interviewId)) notFound();
  const detail = await withPageWorkspace(workspace, user, (scope) =>
    getInterviewDetail(scope, workspace.role, interviewId),
  ).catch((err: unknown) => {
    if (isDomainError(err) && err.code === "NOT_FOUND") notFound();
    throw err;
  });
  return (
    <DesktopLaunch
      link={`kiviro://interview/${interviewId}?workspace=${workspace.workspaceId}`}
      downloadUrl={getEnv().DESKTOP_DOWNLOAD_URL ?? null}
      backHref={`/app/${slug}/interviews/${interviewId}`}
      interview={{
        candidateName: detail.context.candidateName,
        roleTitle: detail.context.roleTitle,
        roundLabel: detail.interview.roundLabel,
        scheduledAt: detail.interview.scheduledAt,
      }}
    />
  );
}
