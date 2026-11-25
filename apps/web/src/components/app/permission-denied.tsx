import { useTranslations } from "next-intl";

export function PermissionDenied({ what }: { what: string }) {
  const t = useTranslations("denied");
  return (
    <div className="max-w-xl rounded-[24px] border border-white/90 bg-white/70 backdrop-blur-xl p-8">
      <h2 className="font-semibold">
        {t("title", { what: t.has(`what.${what}`) ? t(`what.${what}`) : what })}
      </h2>
      <p className="mt-2 text-sm text-muted">{t("body")}</p>
    </div>
  );
}
