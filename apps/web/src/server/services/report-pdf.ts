import "server-only";
import { listSessionsForInterview, type Scope } from "@ii/database";
import { errors, type Role } from "@ii/shared";
import type { AssessmentView } from "@/lib/views/assessments";
import { reportPdfModel, type ReportPdfModel } from "@/lib/report-pdf-model";
import { getSessionAssessment } from "./assessments";
import { getInterviewDetail } from "./interviews";

/**
 * The interview report as a PDF (spec 03 D16). Same access as the review page
 * (`getSessionAssessment`). D39: reports aren't held back for approval; a report no person has
 * approved yet says so on every page.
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
  // D39: any current report exports; the PDF says whether a person has approved it.
  if (!a || a.practice || !a.report) throw errors.notFound("Report");
  return reportPdfModel(a, {
    candidateName: detail.context.candidateName,
    roleTitle: detail.context.roleTitle,
    roundLabel: detail.interview.roundLabel,
    date: a.report.approvedAt ?? a.createdAt,
  });
}
