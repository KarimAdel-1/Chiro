import { getAssessment } from "@ii/database";
import { can } from "@ii/shared";
import { notFound, redirect } from "next/navigation";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";

/**
 * A report link (`reportId` is the assessment): the report lives on its interview's review page,
 * which applies who may see what (D7).
 */
export default async function ReportPage({
  params,
}: {
  params: Promise<{ workspace: string; reportId: string }>;
}) {
  const { workspace: slug, reportId } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "assessments.read") || !/^[0-9a-f-]{36}$/i.test(reportId)) notFound();
  const a = await withPageWorkspace(workspace, user, (scope) => getAssessment(scope, reportId));
  if (!a?.interviewId) notFound();
  redirect(`/app/${slug}/interviews/${a.interviewId}/review`);
}
