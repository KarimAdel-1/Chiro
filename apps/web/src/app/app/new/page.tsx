import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import Link from "next/link";
import { CreateWorkspaceForm } from "@/components/app/create-workspace-form";
import { Logo } from "@/components/logo";
import { requireUser } from "@/server/auth/session";

export async function generateMetadata(): Promise<Metadata> {
  return { title: (await getTranslations("workspacePicker"))("newTitle") };
}

export default async function NewWorkspacePage() {
  await requireUser("/app/new");
  const t = await getTranslations("workspacePicker");
  return (
    <div className="flex min-h-dvh flex-col">
      <header className="px-4 py-5 sm:px-8">
        <Logo href="/app" />
      </header>
      <main id="main" className="mx-auto w-full max-w-lg flex-1 px-4 pt-8 pb-16">
        <div className="rounded-[22px] border border-white/80 bg-surface-raised/90 p-6 backdrop-blur-xl sm:p-8">
          <h1 className="text-xl font-semibold tracking-tight">{t("create")}</h1>
          <p className="mt-1 text-sm text-muted">{t("eachHas")}</p>
          <div className="mt-6">
            <CreateWorkspaceForm />
          </div>
        </div>
        <Link href="/app" className="mt-4 inline-block text-sm text-muted hover:text-ink">
          ← {t("back")}
        </Link>
      </main>
    </div>
  );
}
