import { can, isDomainError } from "@ii/shared";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { AssessmentReview } from "@/components/app/assessment-review";
import { PermissionDenied } from "@/components/app/permission-denied";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { getSessionAssessment } from "@/server/services/assessments";
import { getPracticeSessionView } from "@/server/services/practice";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("pageTitle"))("practiceReview") };
}

/** The review of the caller's own practice session (spec 03 D13): drafts only, never a score. */
export default async function PracticeReviewPage({
  params,
}: {
  params: Promise<{ workspace: string; sessionId: string }>;
}) {
  const { workspace: slug, sessionId } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "practice.run")) return <PermissionDenied what="practice interviews" />;
  if (!/^[0-9a-f-]{36}$/i.test(sessionId)) notFound();
  const data = await withPageWorkspace(workspace, user, async (scope) => ({
    view: await getPracticeSessionView(scope, sessionId),
    payload: await getSessionAssessment(scope, workspace.role, sessionId),
  })).catch((err: unknown) => {
    if (isDomainError(err) && err.code === "NOT_FOUND") notFound();
    throw err;
  });
  const base = `/app/${slug}`;
  return (
    <AssessmentReview
      workspaceId={workspace.workspaceId}
      sessionId={sessionId}
      initial={data.payload}
      header={{
        candidateName: data.view.persona.name,
        roleTitle: data.view.roleTitle,
        roundLabel: "Practice",
        backHref: `${base}/interviews/practice/${sessionId}`,
        backLabel: "Practice",
        transcriptHref: null,
      }}
    />
  );
}
