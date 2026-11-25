import { can } from "@ii/shared";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { PermissionDenied } from "@/components/app/permission-denied";
import { QuestionBankEditor } from "@/components/app/question-bank-editor";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { getQuestionBank } from "@/server/services/question-bank";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("settings"))("bank") };
}

/** The workspace question bank (spec 03 task 3.3). */
export default async function QuestionBankPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace: slug } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "workspace.read")) return <PermissionDenied what="the question bank" />;
  const bank = await withPageWorkspace(workspace, user, (scope) =>
    getQuestionBank(scope, workspace.role),
  );
  return <QuestionBankEditor workspaceId={workspace.workspaceId} initial={bank} />;
}
