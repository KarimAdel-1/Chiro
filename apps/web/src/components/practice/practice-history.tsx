import Link from "next/link";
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
  if (!sessions.length) return null;
  return (
    <Panel className="p-5 sm:p-6">
      <PanelHeader
        title="Your practice sessions"
        subtitle="Only you can see these. They're deleted after the workspace's practice retention."
      />
      <ul className="mt-4 grid gap-2">
        {sessions.map((s) => {
          const running = s.status === "in_progress";
          return (
            <li key={s.id}>
              <Link
                href={`/app/${slug}/interviews/practice/${s.id}`}
                className="flex flex-wrap items-center gap-3 rounded-2xl bg-white/80 px-4 py-3 text-[13px] transition-colors hover:bg-white"
              >
                <span className="min-w-0 flex-1">
                  <span className="block truncate font-medium">
                    {s.personaName ?? "Simulated candidate"}
                    <span className="font-normal text-subtle"> · Simulated candidate</span>
                  </span>
                  <span className="block truncate text-[12.5px] text-muted">
                    {s.roleTitle ?? "Role"} · <LocalDateTime iso={s.startedAt} />
                    {s.durationMs ? ` · ${Math.max(1, Math.round(s.durationMs / 60_000))} min` : ""}
                  </span>
                </span>
                {running ? <Pill tone="violet">In progress</Pill> : <Pill tone="grey">Ended</Pill>}
                <span className="text-[12.5px] font-medium">{running ? "Resume" : "Open"}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </Panel>
  );
}
