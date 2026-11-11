import type { Metadata } from "next";
import { AskCopilot } from "@/components/app/ask-copilot";
import { BigStat, Columns, PageIntro } from "@/components/app/kit";
import { ReportsList } from "@/components/app/reports-list";
import { PipelineMix } from "@/components/app/widgets";
import { REPORTS } from "@/lib/demo/app-data";

export const metadata: Metadata = { title: "Reports" };

export default async function ReportsPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  const base = `/app/${workspace}`;
  const n = (s: string) => REPORTS.filter((r) => r.status === s).length;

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
      <ReportsList base={base} />
    </Columns>
  );
}
