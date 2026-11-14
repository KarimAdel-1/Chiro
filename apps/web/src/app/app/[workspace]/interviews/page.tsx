import type { Metadata } from "next";
import Link from "next/link";
import { InterviewBoard } from "@/components/app/interview-board";
import { BigStat, Columns, PageIntro, Panel, Pill, Priority } from "@/components/app/kit";
import { DesktopAppCard, ScheduleWidget } from "@/components/app/widgets";
import { Icon } from "@/components/icons";
import { Avatar } from "@/components/marketing/animated/kit";
import { INTERVIEWS, candidateById, roleById } from "@/lib/demo/app-data";
import { dayLabel, weekStrip } from "@/lib/demo/dates";
import { candidateSearch } from "@/lib/links";

export const metadata: Metadata = { title: "Interviews" };

export default async function InterviewsPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace } = await params;
  const base = `/app/${workspace}`;
  const dayLabels = Object.fromEntries(
    [...new Set(INTERVIEWS.map((i) => i.dayOffset))].map((d) => [d, dayLabel(d)]),
  );
  const next = INTERVIEWS.find((i) => i.id === "i2")!;
  const nc = candidateById(next.candidateId)!;
  const nr = roleById(next.roleId)!;
  const gaps = nr.requirements.filter((r) => !nc.matched.includes(r));

  return (
    <Columns
      rail={
        <>
          <DesktopAppCard />
          <Priority desktopOnly>
            <ScheduleWidget
              days={weekStrip()}
              kinds={["Screening", "Technical", "Final"]}
              items={INTERVIEWS.map((i) => ({
                dayOffset: i.dayOffset,
                time: i.time,
                kind: i.kind.includes("Screening")
                  ? "Screening"
                  : i.kind.includes("Final")
                    ? "Final"
                    : "Technical",
                title: `${i.kind} with ${candidateById(i.candidateId)!.name}`,
                href: candidateSearch(base, candidateById(i.candidateId)!.name),
              }))}
            />
          </Priority>
        </>
      }
    >
      <PageIntro
        title="Interviews"
        subtitle="Prepare, run with the desktop copilot, then review."
        stats={
          <>
            <BigStat
              value={INTERVIEWS.filter((i) => i.dayOffset === 0).length}
              pad={2}
              label="Today"
              icon="calendar"
            />
            <BigStat
              value={INTERVIEWS.filter((i) => i.dayOffset >= 0).length}
              pad={2}
              label="This week"
              icon="interviews"
            />
            <BigStat
              value={INTERVIEWS.filter((i) => i.status === "awaiting_review").length}
              pad={2}
              label="To review"
              icon="eye"
            />
          </>
        }
      />

      {/* Next up: briefing at a glance */}
      <Panel className="relative isolate overflow-hidden p-5 sm:p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="flex items-center gap-4">
            <Avatar name={nc.name} size={56} />
            <div>
              <p className="flex items-center gap-2 text-[12px] text-accent-strong">
                <span className="h-2 w-2 animate-pulse-soft rounded-full bg-accent" />
                Next up · Today {next.time}
              </p>
              <h2 className="mt-1 text-[22px] font-normal tracking-[-0.02em]">
                {next.kind} with {nc.name}
              </h2>
              <p className="text-[13px] text-muted">
                {nr.title} · {next.duration} · {next.mode}
              </p>
            </div>
          </div>
          <div className="flex gap-2">
            <Link
              href={candidateSearch(base, nc.name)}
              className="flex h-10 items-center rounded-full border border-line bg-white px-4 text-[13px] font-medium hover:bg-surface"
            >
              Open briefing
            </Link>
            <button
              type="button"
              className="flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-[13px] font-medium text-white hover:bg-[#26262c]"
            >
              <Icon name="desktop" className="h-4 w-4" /> Start in desktop app
            </button>
          </div>
        </div>
        <div className="mt-6 grid gap-3 md:grid-cols-3">
          <div className="rounded-2xl bg-white/80 p-4">
            <p className="text-[12px] text-subtle">Claims to verify</p>
            <p className="mt-2 text-[13px] leading-relaxed">
              &ldquo;Cut median page load by 38% with a performance budget in CI.&rdquo;
            </p>
          </div>
          <div className="rounded-2xl bg-white/80 p-4">
            <p className="text-[12px] text-subtle">Gaps to explore</p>
            <div className="mt-2 flex flex-wrap gap-1.5">
              {gaps.slice(0, 4).map((g) => (
                <Pill key={g} tone="amber" dot={false}>
                  {g}
                </Pill>
              ))}
            </div>
          </div>
          <div className="rounded-2xl bg-white/80 p-4">
            <p className="text-[12px] text-subtle">Candidate notice</p>
            <p className="mt-2 flex items-center gap-2 text-[13px]">
              <Icon name="shield" className="h-4 w-4 text-success" /> Sent with the invitation
            </p>
            <p className="mt-1 text-[11.5px] text-subtle">You confirm it again before recording.</p>
          </div>
        </div>
      </Panel>

      <InterviewBoard base={base} dayLabels={dayLabels} />
    </Columns>
  );
}
