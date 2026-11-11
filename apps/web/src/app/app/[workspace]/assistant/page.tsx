import type { Metadata } from "next";
import { Assistant } from "@/components/app/assistant";

export const metadata: Metadata = { title: "Ask Copilot" };

export default async function AssistantPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const { workspace } = await params;
  const { q } = await searchParams;
  return <Assistant base={`/app/${workspace}`} initial={q} />;
}
