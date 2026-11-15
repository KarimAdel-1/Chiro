"use client";

import Link from "next/link";
import type { InterviewView } from "@/lib/views/interviews";
import { Pill, type Tone } from "./kit";
import { LocalDateTime } from "./local-time";

const STATUS: Record<InterviewView["status"], { label: string; tone: Tone }> = {
  scheduled: { label: "Scheduled", tone: "blue" },
  in_progress: { label: "In progress", tone: "violet" },
  syncing: { label: "Syncing", tone: "violet" },
  completed: { label: "Completed", tone: "green" },
  failed: { label: "Failed", tone: "red" },
  cancelled: { label: "Cancelled", tone: "grey" },
};

/** The candidate's interviews, cancelled ones included (spec 05 Req 10.2), soonest first. */
export function CandidateInterviews({
  base,
  interviews,
}: {
  base: string;
  interviews: InterviewView[];
}) {
  if (interviews.length === 0) {
    return <p className="mt-3 text-[13px] text-subtle">No interviews scheduled.</p>;
  }
  return (
    <ul className="mt-4 space-y-2">
      {interviews.map((i) => {
        const s = STATUS[i.status];
        return (
          <li key={i.id}>
            <Link
              href={`${base}/interviews/${i.id}`}
              className="flex flex-wrap items-center gap-x-3 gap-y-1.5 rounded-2xl border border-line/70 bg-white/80 p-3 text-[13px] transition-colors hover:bg-white"
            >
              <span className="min-w-0 flex-1">
                <span className="block font-medium">
                  {i.roundLabel} · {i.roleTitle}
                </span>
                <span className="block text-[12px] text-subtle">
                  <LocalDateTime iso={i.scheduledAt} /> · {i.plannedDurationMin} min ·{" "}
                  {i.interviewers.length
                    ? i.interviewers.map((p) => p.name).join(", ")
                    : "No interviewer assigned"}
                </span>
              </span>
              <Pill tone={s.tone}>{s.label}</Pill>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}
