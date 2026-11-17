import { Avatar, Panel, PanelHeader, Pill } from "@ii/ui/live";
import type { BriefingView } from "@ii/validation/api/sessions";
import { useEffect, useState } from "react";
import { call } from "../bridge";
import { AiLabel, Button, Notice, when } from "../kit";

/**
 * Briefing (spec.md §16.8 screen 3, Req 3): what the interviewer needs before the call. Every
 * plan item shows its sources; AI-written text is labelled; there is no score, rating or
 * ranking anywhere on this screen.
 */

type Source = BriefingView["plan"] extends infer P
  ? P extends { items: (infer I)[] }
    ? I extends { sources: (infer S)[] }
      ? S
      : never
    : never
  : never;

function sourceText(s: Source, b: BriefingView): string {
  switch (s.kind) {
    case "cv":
      return `CV: “${s.quote}”`;
    case "requirement":
      return `Requirement: ${b.role.mustHaves.find((m) => m.id === s.requirementId)?.text ?? "role requirement"}`;
    case "competency":
      return "Rubric";
    case "plan_item":
      return "Earlier round";
    case "previous_report":
      return "Earlier report";
  }
}

function Sources({ sources, b }: { sources: Source[]; b: BriefingView }) {
  return (
    <ul className="mt-2 flex flex-wrap gap-1.5">
      {sources.map((s, i) => (
        <li
          key={i}
          className="max-w-full truncate rounded-full bg-surface px-2.5 py-1 text-[11.5px] text-muted"
        >
          {sourceText(s, b)}
        </li>
      ))}
    </ul>
  );
}

export function Briefing({ interviewId, onBack }: { interviewId: string; onBack: () => void }) {
  const [b, setB] = useState<BriefingView | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    call<{ briefing: BriefingView }>("interviews:briefing", { interviewId })
      .then((r) => live && setB(r.briefing))
      .catch((e: Error) => live && setError(e.message));
    return () => {
      live = false;
    };
  }, [interviewId]);

  return (
    <div className="grid gap-4">
      <div>
        <Button variant="ghost" className="h-8 px-2" onClick={onBack}>
          ← Interviews
        </Button>
      </div>
      {error ? <Notice>{error}</Notice> : null}
      {!b && !error ? <p className="text-[13px] text-subtle">Loading the briefing…</p> : null}
      {b ? (
        <>
          <Panel className="p-5 sm:p-6" label="Interview">
            <div className="flex items-start gap-4">
              <Avatar name={b.candidate.name} size={52} />
              <div className="min-w-0 flex-1">
                <h1 className="text-[24px] leading-tight font-normal tracking-[-0.03em]">
                  {b.interview.roundLabel} with {b.candidate.name}
                </h1>
                <p className="mt-1 text-[13px] text-muted">
                  {b.role.title} · {when(b.interview.scheduledAt)} ·{" "}
                  {b.interview.plannedDurationMin} min
                </p>
              </div>
              <div className="hidden shrink-0 flex-col items-end gap-1.5 sm:flex">
                <Button disabled title="Audio setup comes with the next update">
                  Set up capture
                </Button>
                <span className="text-[11.5px] text-subtle">Audio setup is coming next</span>
              </div>
            </div>
          </Panel>

          <div className="grid gap-4 lg:grid-cols-[minmax(0,1fr)_340px]">
            <Panel className="p-5 sm:p-6" label="Interview plan">
              <PanelHeader
                title="Interview plan"
                subtitle={
                  b.plan
                    ? `${b.plan.items.length} question${b.plan.items.length === 1 ? "" : "s"}`
                    : undefined
                }
              />
              {b.plan ? (
                <ol className="mt-4 grid gap-3">
                  {b.plan.items.map((item, n) => (
                    <li key={item.id} className="rounded-2xl bg-white/80 p-4">
                      <p className="flex items-start gap-2 text-[14px] font-medium">
                        <span className="text-subtle tabular-nums">{n + 1}.</span>
                        <span className="flex-1">{item.question}</span>
                        {item.ai ? <AiLabel /> : null}
                      </p>
                      {item.why ? (
                        <p className="mt-1.5 text-[12.5px] text-muted">{item.why}</p>
                      ) : null}
                      <Sources sources={item.sources} b={b} />
                      {item.keyPoints.length ? (
                        <div className="mt-3">
                          <p className="text-[11.5px] font-medium text-subtle">
                            What a good answer includes
                          </p>
                          <ul className="mt-1 grid gap-1">
                            {item.keyPoints.map((k, i) => (
                              <li key={i} className="text-[12.5px] text-muted">
                                • {k.text}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : null}
                    </li>
                  ))}
                </ol>
              ) : (
                <p className="mt-4 rounded-2xl bg-white/80 p-4 text-[13px] text-muted">
                  No plan yet. You can still run the interview; suggestions use the CV and the
                  role&apos;s requirements.
                </p>
              )}
              {b.followUps.length ? (
                <div className="mt-5">
                  <h3 className="text-[13px] font-medium">Follow-ups from earlier rounds</h3>
                  <ul className="mt-2 grid gap-1.5">
                    {b.followUps.map((f) => (
                      <li key={f.reportId + f.text} className="text-[12.5px] text-muted">
                        • {f.text}
                      </li>
                    ))}
                  </ul>
                </div>
              ) : null}
            </Panel>

            <div className="grid content-start gap-4">
              <Panel className="p-5" label="Candidate">
                <PanelHeader title="Candidate" />
                {b.candidate.summary ? (
                  <p className="mt-3 text-[13px] leading-relaxed text-muted">
                    <span className="mr-1.5 align-middle">
                      <AiLabel />
                    </span>
                    {b.candidate.summary}
                  </p>
                ) : null}
                {b.candidate.facts.length ? (
                  <ul className="mt-3 grid gap-1.5">
                    {b.candidate.facts.slice(0, 8).map((f) => (
                      <li key={f.factId} className="text-[12.5px] text-muted">
                        • {f.text}
                      </li>
                    ))}
                  </ul>
                ) : null}
              </Panel>
              <Panel className="p-5" label="Must-haves">
                <PanelHeader title="Must-haves" />
                <ul className="mt-3 grid gap-1.5">
                  {b.role.mustHaves.map((m) => (
                    <li key={m.id} className="text-[12.5px] text-muted">
                      • {m.text}
                    </li>
                  ))}
                </ul>
              </Panel>
              <Panel className="p-5" label="Recording notice">
                <PanelHeader
                  title="Recording notice"
                  action={<Pill tone="grey">Version {b.notice.version}</Pill>}
                />
                <p className="mt-3 text-[12.5px] leading-relaxed text-muted">
                  {b.notice.noticeText}
                </p>
                <p className="mt-2 text-[11.5px] text-subtle">
                  {b.notice.recordingEnabled
                    ? "Recorded and transcribed"
                    : "Transcribed, not recorded"}{" "}
                  ·{" "}
                  {b.notice.consentMode === "explicit_agreement"
                    ? "The candidate is asked to agree"
                    : "The candidate is told"}
                </p>
              </Panel>
            </div>
          </div>
        </>
      ) : null}
    </div>
  );
}
