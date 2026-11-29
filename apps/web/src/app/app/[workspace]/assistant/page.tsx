import type { Metadata } from "next";
import { Assistant } from "@/components/app/assistant";
import { requireWorkspace } from "@/server/auth/session";

export const metadata: Metadata = { title: "Ask Copilot" };

export default async function AssistantPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<{ q?: string }>;
}) {
  const { workspace: slug } = await params;
  const { workspace } = await requireWorkspace(slug);
  const { q } = await searchParams;
  return <Assistant base={`/app/${slug}`} workspaceId={workspace.workspaceId} initial={q} />;
}
