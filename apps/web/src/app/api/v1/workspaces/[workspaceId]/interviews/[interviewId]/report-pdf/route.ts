import { z } from "zod";
import { withApi } from "@/server/api/with-api";
import { renderInterviewReportPdf } from "@/server/pdf/interview-report";
import { loadReportPdf } from "@/server/services/report-pdf";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const params = z.object({ workspaceId: z.uuid(), interviewId: z.uuid() });

/** The approved interview report as a PDF download (spec 03 D16). */
export const GET = withApi({
  permission: "assessments.read",
  params,
  handler: async ({ scope, workspace, params }) => {
    const model = await loadReportPdf(scope, workspace.role, params.interviewId);
    const pdf = await renderInterviewReportPdf(model);
    // Header values must be Latin-1: an ASCII fallback name, and the real name (Arabic, accents)
    // as RFC 5987 `filename*`, which browsers prefer.
    const file = `${model.candidateName.replace(/[^\p{L}\p{N}]+/gu, "_")}_Interview_Report.pdf`;
    const ascii =
      file.replace(/[^A-Za-z0-9_.-]+/g, "_").replace(/^_+/, "") || "Interview_Report.pdf";
    return new Response(new Uint8Array(pdf), {
      headers: {
        "content-type": "application/pdf",
        "content-disposition": `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(file)}`,
        "cache-control": "private, no-store",
      },
    });
  },
});
