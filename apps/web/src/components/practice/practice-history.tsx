import { useTranslations } from "next-intl";
import { Panel, PanelHeader, Pill } from "@/components/app/kit";
import { LocalDateTime } from "@/components/app/local-time";

/**
 * "Your practice sessions" (spec 06 Req 33.2): the caller's own practice sessions, so a running
 * one can be resumed and an ended one reopened (transcript and review). Practice stays off the
 * Interviews board and every hiring list (Req 33.1); only its owner sees this list.
 */

export type PracticeHistoryItem = {
  id: string;
  status: string;
  startedAt: string;
  durationMs: number | null;
  personaName: string | null;
  roleTitle: string | null;
};

export function PracticeHistory({
  slug,
  sessions,
}: {
  slug: string;
  sessions: PracticeHistoryItem[];
}) {
  const t = useTranslations("practiceHistory");
  if (!sessions.length) return null;
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader title={t("title")} subtitle={t("subtitle")} />
      <ul className="mt-4 grid gap-2">
        {sessions.map((s) => {
          const running = s.status === "in_progress";
          return (
            <li key={s.id}>
              {/* A plain link (full page load): the practice room's response allows the
                  microphone; a client-side navigation would keep this page's policy. */}
              <a
                href={`/app/${slug}/interviews/practice/${s.id}`}
                className="flex flex-wrap items-center gap-3 rounded-2xl bg-white/80 px-4 py-3 text-[13px] transition-colors hover:bg-white"
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-medium break-words sm:truncate">
                    {s.personaName ?? t("persona")}
                    <span className="font-normal text-subtle"> · {t("persona")}</span>
                  </span>
                  <span className="block text-[12.5px] break-words text-muted sm:truncate">
                    {s.roleTitle ?? t("role")} · <LocalDateTime iso={s.startedAt} />
                    {s.durationMs
                      ? ` · ${t("minutes", { n: Math.max(1, Math.round(s.durationMs / 60_000)) })}`
                      : ""}
                  </span>
                </span>
                {running ? (
                  <Pill tone="violet">{t("inProgress")}</Pill>
                ) : (
                  <Pill tone="grey">{t("ended")}</Pill>
                )}
                <span className="text-[12.5px] font-medium">
                  {running ? t("resume") : t("open")}
                </span>
              </a>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
