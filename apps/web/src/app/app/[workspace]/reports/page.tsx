import { can } from "@ii/shared";
import type { Metadata } from "next";
import { AskCopilot } from "@/components/app/ask-copilot";
import { BigStat, Columns, PageIntro } from "@/components/app/kit";
import { PermissionDenied } from "@/components/app/permission-denied";
import { ReportsList } from "@/components/app/reports-list";
import { PipelineMix } from "@/components/app/widgets";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { listReportItems } from "@/server/services/assessments";

export const metadata: Metadata = { title: "Reports" };

/** Reports (spec 03 task 6.3): drafted after each interview, approved by people (D7). */
export default async function ReportsPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace: slug } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "assessments.read")) return <PermissionDenied what="reports" />;
  const items = await withPageWorkspace(workspace, user, (scope) =>
    listReportItems(scope, workspace.role),
  );
  const base = `/app/${slug}`;
  const n = (s: string) => items.filter((r) => r.status === s).length;

  return (
    <Columns
      rail={
        <>
          <AskCopilot base={base} compact className="hidden lg:flex" />
          <PipelineMix
            title="Report status"
            items={[
              { label: "Approved", value: n("approved"), tone: "bg-[#7fd6a6]" },
              { label: "Needs review", value: n("needs_review"), tone: "bg-[#b9a3ff]" },
              { label: "Draft", value: n("draft"), tone: "bg-[#f5d84a]" },
            ]}
          />
        </>
      }
    >
      <PageIntro
        title="Reports"
        subtitle="Drafted from the interview. Approved by people."
        stats={
          <>
            <BigStat value={n("needs_review")} pad={2} label="Needs review" icon="eye" />
            <BigStat value={n("draft")} pad={2} label="Drafts" icon="doc" />
            <BigStat value={n("approved")} pad={2} label="Approved" icon="check" />
          </>
        }
      />
      <ReportsList base={base} items={items} />
    </Columns>
  );
}
