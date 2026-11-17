import { Avatar, LiveIcon, Panel, PanelHeader, Pill } from "@ii/ui/live";
import type { DesktopInterviewItem } from "@ii/validation/api/desktop";
import { useEffect, useState } from "react";
import { call } from "../bridge";
import { Button, Notice, when } from "../kit";

/**
 * Today (spec.md §16.8 screen 2, Req 2): the interviews this user is assigned to, today or
 * every upcoming one. Only list fields: no CV text and no score.
 */
export function Today({
  workspaceId,
  onOpen,
}: {
  workspaceId: string;
  onOpen: (id: string) => void;
}) {
  const [range, setRange] = useState<"today" | "week">("today");
  const [items, setItems] = useState<DesktopInterviewItem[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    setItems(null);
    setError(null);
    call<{ items: DesktopInterviewItem[] }>("interviews:list", { range })
      .then((r) => live && setItems(r.items))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [range, workspaceId]);

  return (
    <Panel className="p-5 sm:p-6" label="Interviews">
      <PanelHeader
        title={range === "today" ? "Today" : "Upcoming"}
        subtitle="Interviews you're assigned to"
        action={
          <Button
            variant="secondary"
            className="h-9"
            onClick={() => setRange(range === "today" ? "week" : "today")}
          >
            {range === "today" ? "Show all upcoming" : "Show today"}
          </Button>
        }
      />
      <div className="mt-5">
        {error ? <Notice>{error}</Notice> : null}
        {!items && !error ? <p className="text-[13px] text-subtle">Loading…</p> : null}
        {items && items.length === 0 ? (
          <p className="rounded-2xl bg-white/80 p-5 text-[13.5px] text-muted">
            {range === "today"
              ? "No interviews assigned for today."
              : "No upcoming interviews assigned to you."}
          </p>
        ) : null}
        {items && items.length ? (
          <ul className="grid gap-2">
            {items.map((i) => (
              <li key={i.id}>
                <button
                  type="button"
                  onClick={() => onOpen(i.id)}
                  className="flex w-full items-center gap-4 rounded-2xl bg-white/80 p-4 text-left transition-colors hover:bg-white"
                >
                  <Avatar name={i.candidateName} size={40} />
                  <span className="min-w-0 flex-1">
                    <span className="flex flex-wrap items-center gap-2">
                      <span className="truncate text-[14.5px] font-medium">{i.candidateName}</span>
                      {i.inProgressElsewhere ? (
                        <Pill tone="violet">In progress elsewhere</Pill>
                      ) : null}
                    </span>
                    <span className="mt-0.5 block truncate text-[12.5px] text-muted">
                      {i.roundLabel} · {i.roleTitle}
                    </span>
                  </span>
                  <span className="shrink-0 text-right text-[12.5px]">
                    <span className="block font-medium">{when(i.scheduledAt)}</span>
                    <span className="text-subtle">{i.plannedDurationMin} min</span>
                  </span>
                  <LiveIcon name="send" className="h-4 w-4 shrink-0 text-subtle" />
                </button>
              </li>
            ))}
          </ul>
        ) : null}
      </div>
    </Panel>
  );
}
