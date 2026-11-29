import { listSessionsForInterview } from "@ii/database";
import { can, isDomainError } from "@ii/shared";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { notFound } from "next/navigation";
import { AssessmentReview } from "@/components/app/assessment-review";
import { Panel } from "@/components/app/kit";
import { PermissionDenied } from "@/components/app/permission-denied";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { getSessionAssessment } from "@/server/services/assessments";
import { getInterviewDetail } from "@/server/services/interviews";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("pageTitle"))("interviewReview") };
}

/** The post-interview review of an interview's latest session (spec 03 task 6.2). */
export default async function InterviewReviewPage({
  params,
}: {
  params: Promise<{ workspace: string; interviewId: string }>;
}) {
  const { workspace: slug, interviewId } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "assessments.read"))
    return <PermissionDenied what="interview reviews" />;
  if (!/^[0-9a-f-]{36}$/i.test(interviewId)) notFound();
  const data = await withPageWorkspace(workspace, user, async (scope) => {
    const detail = await getInterviewDetail(scope, workspace.role, interviewId);
    const [latest] = (await listSessionsForInterview(scope, interviewId)).filter(
      (s) => s.kind === "interview",
    );
    if (!latest) return { detail, session: null, payload: null };
    return {
      detail,
      session: latest,
      payload: await getSessionAssessment(scope, workspace.role, latest.id),
    };
  }).catch((err: unknown) => {
    if (isDomainError(err) && err.code === "NOT_FOUND") notFound();
    throw err;
  });
  const base = `/app/${slug}`;
  if (!data.session || !data.payload)
    return (
      <Panel className="mx-auto max-w-[1180px] p-6 text-[14px] text-muted">
        {(await getTranslations("review"))("noSession")}
      </Panel>
    );
  return (
    <AssessmentReview
      workspaceId={workspace.workspaceId}
      sessionId={data.session.id}
      initial={data.payload}
      header={{
        candidateName: data.detail.context.candidateName,
        roleTitle: data.detail.context.roleTitle,
        roundLabel: data.detail.interview.roundLabel,
        backHref: `${base}/interviews/${interviewId}`,
        backLabel: "Interview",
        transcriptHref: `${base}/interviews/${interviewId}`,
      }}
    />
  );
}
