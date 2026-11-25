import { useTranslations } from "next-intl";
import { Panel } from "@/components/app/kit";

/** Shown inside the app shell while a workspace page loads. Calm placeholders, no spinner. */
export default function WorkspaceLoading() {
  const t = useTranslations("common");
  return (
    <div role="status" aria-live="polite" aria-busy="true" className="space-y-4">
      <span className="sr-only">{t("loading")}</span>
      <div aria-hidden="true" className="h-8 w-56 animate-pulse rounded-full bg-white/70" />
      <div
        aria-hidden="true"
        className="grid grid-cols-[minmax(0,1fr)] gap-4 md:grid-cols-[minmax(0,2fr)_minmax(0,1fr)]"
      >
        <Panel className="h-72 animate-pulse" as="div">
          {null}
        </Panel>
        <Panel className="h-72 animate-pulse" as="div">
          {null}
        </Panel>
      </div>
    </div>
  );
}
