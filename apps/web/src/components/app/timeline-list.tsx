import { useLocale, useTranslations } from "next-intl";
import type { TimelineEventView } from "@/lib/views/candidates";
import { defaultLabel } from "@/i18n/labels";

type Tr = ReturnType<typeof useTranslations>;

function title(e: TimelineEventView, t: Tr, td: Tr): string {
  const stage = (l: string) => defaultLabel(td, "stage", l);
  switch (e.kind) {
    case "candidate_added":
      return t("added");
    case "application_created":
      return t("applied", { role: e.roleTitle, stage: stage(e.stageLabel) });
    case "stage_changed":
      return `${e.roleTitle}: ${stage(e.fromLabel)} → ${stage(e.toLabel)}`;
    case "document_uploaded":
      return t("cvUploaded", { file: e.fileName });
    case "profile_reviewed":
      return t("profileReviewed", { v: e.version });
    case "note":
      return t("note", { role: e.roleTitle });
  }
}

/** Candidate activity, newest first (Req 11.1). Dates in the viewer's locale. */
export function TimelineList({ events }: { events: TimelineEventView[] }) {
  const t = useTranslations("timeline");
  const td = useTranslations("defaults");
  const locale = useLocale();
  const dateFmt = new Intl.DateTimeFormat(locale === "en" ? undefined : locale, {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  if (events.length === 0) {
    return <p className="text-[13px] text-subtle">{t("none")}</p>;
  }
  return (
    <ol className="relative space-y-5 ps-5 before:absolute before:start-[5px] before:top-1 before:bottom-1 before:w-px before:bg-line">
      {events.map((e) => (
        <li key={e.id} className="relative text-[13px]">
          <span className="absolute -start-5 top-1.5 h-[11px] w-[11px] rounded-full border-2 border-white bg-accent" />
          <p className="font-medium">{title(e, t, td)}</p>
          {e.kind === "note" || (e.kind === "stage_changed" && e.note) ? (
            <p className="mt-1 rounded-xl bg-surface px-3 py-2 text-[12.5px] whitespace-pre-line text-muted">
              {e.kind === "note" ? e.body : e.note}
            </p>
          ) : null}
          <p className="mt-0.5 text-[11.5px] text-subtle">
            <time dateTime={e.at} suppressHydrationWarning>
              {dateFmt.format(new Date(e.at))}
            </time>{" "}
            · {e.by}
          </p>
        </li>
      ))}
    </ol>
  );
}
