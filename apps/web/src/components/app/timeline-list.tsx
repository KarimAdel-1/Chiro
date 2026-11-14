import type { TimelineEventView } from "@/lib/views/candidates";

const dateFmt = new Intl.DateTimeFormat(undefined, {
  day: "numeric",
  month: "short",
  hour: "2-digit",
  minute: "2-digit",
});

function title(e: TimelineEventView): string {
  switch (e.kind) {
    case "candidate_added":
      return "Candidate added";
    case "application_created":
      return `Applied to ${e.roleTitle} · ${e.stageLabel}`;
    case "stage_changed":
      return `${e.roleTitle}: ${e.fromLabel} → ${e.toLabel}`;
    case "document_uploaded":
      return `CV uploaded · ${e.fileName}`;
    case "profile_reviewed":
      return `Profile reviewed (version ${e.version})`;
    case "note":
      return `Note on ${e.roleTitle}`;
  }
}

/** Candidate activity, newest first (Req 11.1). Dates in the viewer's locale. */
export function TimelineList({ events }: { events: TimelineEventView[] }) {
  if (events.length === 0) {
    return <p className="text-[13px] text-subtle">No activity yet.</p>;
  }
  return (
    <ol className="relative space-y-5 pl-5 before:absolute before:top-1 before:bottom-1 before:left-[5px] before:w-px before:bg-line">
      {events.map((e) => (
        <li key={e.id} className="relative text-[13px]">
          <span className="absolute top-1.5 -left-5 h-[11px] w-[11px] rounded-full border-2 border-white bg-accent" />
          <p className="font-medium">{title(e)}</p>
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
