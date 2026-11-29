import { PixelGhost } from "@ii/ui";
import { getTranslations } from "next-intl/server";
import { ButtonLink } from "@/components/ui";

export default async function NotFound() {
  const t = await getTranslations("notFound");
  return (
    <main
      id="main"
      className="flex min-h-dvh flex-col items-center justify-center px-4 text-center"
    >
      <PixelGhost className="h-20 w-20" />
      <p className="mt-4 font-mono text-sm text-accent">404</p>
      <h1 className="mt-2 text-2xl font-semibold tracking-tight">{t("title")}</h1>
      <p className="mt-2 max-w-sm text-sm text-muted">{t("body")}</p>
      <div className="mt-6 flex gap-3">
        <ButtonLink href="/">{t("home")}</ButtonLink>
        <ButtonLink href="/app" variant="secondary">
          {t("app")}
        </ButtonLink>
      </div>
    </main>
  );
}
