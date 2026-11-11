import type { Metadata } from "next";
import { AskCopilot } from "@/components/app/ask-copilot";
import { CandidatesTable } from "@/components/app/candidates-table";
import { BigStat, Columns, PageIntro } from "@/components/app/kit";
import { RatioCard } from "@/components/app/widgets";
import { CANDIDATES } from "@/lib/demo/app-data";

export const metadata: Metadata = { title: "Candidates" };

export default async function CandidatesPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<{ role?: string }>;
}) {
  const { workspace } = await params;
  const { role } = await searchParams;
  const base = `/app/${workspace}`;
  const inReview = CANDIDATES.filter((c) => c.stage === "interview" || c.stage === "assessment");

  return (
    <Columns
      rail={
        <>
          <AskCopilot base={base} compact className="hidden lg:flex" />
          <RatioCard
            title="Applying ratio"
            subtitle="This week"
            value={33}
            current={64}
            previous={48}
            href={`${base}/roles`}
          />
        </>
      }
    >
      <PageIntro
        title="Welcome back,"
        subtitle="Great talent awaits. Let's hire with evidence."
        stats={
          <>
            <BigStat value={67} label="New applied" icon="candidates" />
            <BigStat value={inReview.length} pad={2} label="In review" icon="eye" />
            <BigStat value={6} pad={2} label="Offered" icon="check" />
          </>
        }
      />
      <CandidatesTable base={base} role={role} />
    </Columns>
  );
}
