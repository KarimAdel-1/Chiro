import type { Metadata } from "next";
import { AskCopilot } from "@/components/app/ask-copilot";
import { BigStat, Columns, PageIntro } from "@/components/app/kit";
import { RolesGrid } from "@/components/app/roles-grid";
import { GaugeCard } from "@/components/app/widgets";
import { ROLES } from "@/lib/demo/app-data";

export const metadata: Metadata = { title: "Roles" };

export default async function RolesPage({ params }: { params: Promise<{ workspace: string }> }) {
  const { workspace } = await params;
  const base = `/app/${workspace}`;
  const sum = (k: "applicants" | "interviewing" | "hired") => ROLES.reduce((a, r) => a + r[k], 0);

  return (
    <Columns
      rail={
        <>
          <AskCopilot base={base} compact className="hidden lg:flex" />
          <GaugeCard
            title="Hiring insights"
            subtitle="This quarter"
            value={62}
            display={6.2}
            decimals={1}
            label="Avg. weeks to hire"
            legend={[
              { label: "Senior Frontend Engineer", value: "52%", tone: "bg-accent" },
              { label: "Backend Engineer", value: "44%", tone: "bg-aurora-pink" },
              { label: "Product Designer", value: "16%", tone: "bg-ink/15" },
            ]}
          />
        </>
      }
    >
      <PageIntro
        crumbs={[{ label: "Dashboard", href: base }, { label: "Roles" }]}
        title="Active roles"
        stats={
          <>
            <BigStat value={sum("applicants")} label="Total applied" icon="doc" />
            <BigStat value={sum("interviewing")} label="Interviewing" icon="candidates" />
            <BigStat value={sum("hired")} pad={2} label="Hired" icon="check" />
          </>
        }
      />
      <RolesGrid base={base} />
    </Columns>
  );
}
