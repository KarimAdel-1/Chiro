import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { ReportReview } from "@/components/app/report-review";
import { answersFor, candidateById, reportById, roleById } from "@/lib/demo/app-data";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ reportId: string }>;
}): Promise<Metadata> {
  const { reportId } = await params;
  const r = reportById(reportId);
  return { title: r ? `Report · ${candidateById(r.candidateId)?.name}` : "Report" };
}

export default async function ReportPage({
  params,
}: {
  params: Promise<{ workspace: string; reportId: string }>;
}) {
  const { workspace, reportId } = await params;
  const report = reportById(reportId);
  if (!report) notFound();
  const candidate = candidateById(report.candidateId)!;
  const role = roleById(report.roleId)!;
  return (
    <ReportReview
      base={`/app/${workspace}`}
      report={report}
      candidate={candidate}
      role={role}
      answers={answersFor(role.id)}
    />
  );
}
