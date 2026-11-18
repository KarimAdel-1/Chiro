import "server-only";
import { listSessionsForInterview, type Scope } from "@ii/database";
import { errors, type Role } from "@ii/shared";
import type { AssessmentView } from "@/lib/views/assessments";
import { reportPdfModel, type ReportPdfModel } from "@/lib/report-pdf-model";
import { getSessionAssessment } from "./assessments";
import { getInterviewDetail } from "./interviews";

/**
 * The approved interview report as a PDF (spec 03 D16). Same access as the review page
 * (`getSessionAssessment`: assigned interviewers, recruiters and owners; hiring managers see
 * approved reports only), and only an approved report is exported: the PDF is the document that
 * leaves the app, so it never carries an unconfirmed draft.
 */
export async function loadReportPdf(
  scope: Scope,
  role: Role,
  interviewId: string,
): Promise<ReportPdfModel> {
  const detail = await getInterviewDetail(scope, role, interviewId);
  const [latest] = (await listSessionsForInterview(scope, interviewId)).filter(
    (s) => s.kind === "interview",
  );
  if (!latest) throw errors.notFound("Report");
  const payload = await getSessionAssessment(scope, role, latest.id);
  const a: AssessmentView | null = payload.assessment;
  if (!a || a.practice || a.report?.status !== "approved") throw errors.notFound("Approved report");
  return reportPdfModel(a, {
    candidateName: detail.context.candidateName,
    roleTitle: detail.context.roleTitle,
    roundLabel: detail.interview.roundLabel,
    date: a.report.approvedAt ?? a.createdAt,
  });
}
