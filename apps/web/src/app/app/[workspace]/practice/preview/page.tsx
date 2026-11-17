import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PageIntro } from "@/components/app/kit";
import { PracticeRoom } from "@/components/live/practice-room";

export const metadata: Metadata = {
  title: "Practice interview (preview)",
  robots: { index: false },
};

/**
 * Preview of the browser practice interview on demo data (spec 06 D30: the dashboard's UI).
 * Development only; tasks 13–16 replace it with the real page.
 */
export default async function PracticePreviewPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  if (process.env.NODE_ENV === "production") notFound();
  const { workspace } = await params;
  const base = `/app/${workspace}`;
  return (
    <div className="flex flex-col gap-4">
      <PageIntro
        crumbs={[
          { label: "Interviews", href: `${base}/interviews` },
          { label: "Practice interview" },
        ]}
        title="Practice interview"
        subtitle="Senior Backend Engineer · nothing here touches real candidates"
      />
      <PracticeRoom />
    </div>
  );
}
