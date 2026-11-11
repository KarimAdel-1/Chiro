import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { Panel, PanelHeader, Pill, RoundButton, ScoreChip, Tag } from "@/components/app/kit";
import { ScoreRing } from "@/components/app/score-ring";
import { StageStepper } from "@/components/app/stage-stepper";
import { Icon } from "@/components/icons";
import { Avatar } from "@/components/marketing/animated/kit";
import { Bar } from "@/components/marketing/animated/kit";
import {
  INTERVIEWS,
  LEVEL_LABEL,
  LEVEL_POINTS,
  STAGES,
  candidateById,
  roleById,
  scoreOf,
  stageLabel,
} from "@/lib/demo/app-data";
import { dayLabel } from "@/lib/demo/dates";

export async function generateMetadata({
  params,
}: {
  params: Promise<{ candidateId: string }>;
}): Promise<Metadata> {
  const { candidateId } = await params;
  return { title: candidateById(candidateId)?.name ?? "Candidate" };
}

export default async function CandidatePage({
  params,
}: {
  params: Promise<{ workspace: string; candidateId: string }>;
}) {
  const { workspace, candidateId } = await params;
  const c = candidateById(candidateId);
  if (!c) notFound();
  const role = roleById(c.roleId)!;
  const base = `/app/${workspace}`;
  const score = scoreOf(c);
  const matched = role.requirements.filter((r) => c.matched.includes(r));
  const gaps = role.requirements.filter((r) => !c.matched.includes(r));
  const matchPct = Math.round((matched.length / role.requirements.length) * 100);
  const interviews = INTERVIEWS.filter((i) => i.candidateId === c.id);

  // Fictional stage dates up to the current stage.
  const idx = STAGES.findIndex((s) => s.id === c.stage);
  const sample = ["Oct 21", "Oct 24", "Oct 30", "Nov 6", "Nov 8", "Nov 10"];
  const dates = Object.fromEntries(STAGES.slice(0, idx + 1).map((s, i) => [s.id, sample[i]]));

  return (
    <div className="mx-auto grid max-w-[1180px] grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex items-center gap-2 text-[13px]">
        <RoundButton
          icon="arrowRight"
          label="Back"
          href={`${base}/candidates`}
          className="rotate-180"
        />
        <span className="ml-2 text-subtle">
          <Link href={`${base}/candidates`} className="hover:text-ink">
            Candidates
          </Link>{" "}
          / <span className="text-ink">{c.name}</span>
        </span>
      </div>

      <Panel className="p-5 sm:p-6">
        <div className="flex items-start gap-4 sm:gap-5">
          <Avatar name={c.name} size={60} />
          <div className="min-w-0 flex-1">
            <h1 className="text-[24px] leading-tight font-normal tracking-[-0.03em] sm:text-[30px]">
              {c.name}
            </h1>
            <p className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted">
              <span className="flex items-center gap-1.5">
                <Icon name="roles" className="h-4 w-4" /> {c.headline}
              </span>
              <span className="flex items-center gap-1.5">
                <Icon name="globe" className="h-4 w-4" /> {c.location}
              </span>
            </p>
          </div>
          <RoundButton icon="more" label="More actions" />
        </div>

        <div className="mt-6 flex flex-wrap items-end justify-between gap-5">
          <dl className="grid w-full grid-cols-2 gap-x-6 gap-y-4 text-[13px] sm:w-auto sm:grid-cols-4 sm:gap-x-10">
            <div>
              <dt className="text-[12px] text-subtle">Applied on</dt>
              <dd className="mt-1 font-medium">{c.appliedOn}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-subtle">Role</dt>
              <dd className="mt-1 font-medium">{role.title}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-subtle">Current stage</dt>
              <dd className="mt-1 font-medium text-accent-strong">{stageLabel(c.stage)}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-subtle">Next interview</dt>
              <dd className="mt-1 font-medium">{c.nextInterview ?? "Not scheduled"}</dd>
            </div>
          </dl>
          <div className="flex w-full gap-2 sm:w-auto [&>*]:flex-1 [&>*]:justify-center sm:[&>*]:flex-none">
            <Link
              href={`${base}/interviews`}
              className="flex h-10 items-center gap-2 rounded-full border border-line bg-white px-4 text-[13px] font-medium hover:bg-surface"
            >
              <Icon name="calendar" className="h-4 w-4" /> Schedule
            </Link>
            <a
              href={`mailto:${c.email}`}
              className="flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-[13px] font-medium text-white hover:bg-[#26262c]"
            >
              <Icon name="arrowUpRight" className="h-4 w-4" /> Send email
            </a>
          </div>
        </div>

        <div className="mt-6">
          <StageStepper stage={c.stage} dates={dates} days={c.daysInStage} />
        </div>
      </Panel>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          <Panel className="p-5 sm:p-6">
            <PanelHeader title="About" />
            <p className="mt-3 text-[13.5px] leading-relaxed text-muted">{c.summary}</p>
          </Panel>

          <Panel className="p-5 sm:p-6">
            <PanelHeader title="Work experience" />
            <ol className="mt-5 space-y-6">
              {c.experience.map((e) => (
                <li key={e.company} className="flex gap-4">
                  <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-white text-[15px] font-semibold">
                    {e.company.slice(0, 1)}
                  </span>
                  <div className="min-w-0">
                    <p className="text-[14px] font-medium">{e.company}</p>
                    <p className="text-[13px] text-muted">{e.title}</p>
                    <p className="mt-0.5 text-[12px] text-subtle">{e.period}</p>
                    <ul className="mt-2 space-y-1 text-[12.5px] text-muted">
                      {e.points.map((p) => (
                        <li key={p} className="flex gap-2">
                          <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-subtle" />
                          {p}
                        </li>
                      ))}
                    </ul>
                  </div>
                </li>
              ))}
            </ol>
          </Panel>

          <Panel className="p-5 sm:p-6">
            <PanelHeader title="Professional skills" />
            <div className="mt-4 flex flex-wrap gap-2">
              {c.skills.map((s) => (
                <Tag key={s} className="px-3 py-1.5 text-[12.5px]">
                  {s}
                </Tag>
              ))}
            </div>
          </Panel>
        </div>

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          <Panel className="p-5 sm:p-6">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-ink text-white">
                <Icon name="spark" className="h-[18px] w-[18px]" />
              </span>
              <h2 className="flex-1 text-[16px] font-medium">CV vs requirements</h2>
              <Pill tone={matchPct >= 75 ? "green" : matchPct >= 50 ? "amber" : "grey"} dot={false}>
                {matchPct >= 75 ? "Strong match" : matchPct >= 50 ? "Partial match" : "Few matches"}
              </Pill>
            </div>
            <p className="mt-5 text-[30px] leading-none font-medium tracking-[-0.03em]">
              {matchPct}%
            </p>
            <p className="mt-1.5 text-[12px] text-subtle">
              {matched.length} of {role.requirements.length} requirements supported by the CV
            </p>
            <ul className="mt-5 grid grid-cols-2 gap-x-4 gap-y-2.5 text-[13px] xl:grid-cols-3">
              {matched.map((r) => (
                <li key={r} className="flex items-center gap-2">
                  <Icon name="check" className="h-4 w-4 shrink-0 text-success" /> {r}
                </li>
              ))}
              {gaps.map((r) => (
                <li key={r} className="flex items-center gap-2 text-subtle">
                  <span className="h-4 w-4 shrink-0 rounded-full border border-dashed border-line-strong" />
                  {r}
                </li>
              ))}
            </ul>
            {gaps.length ? (
              <div className="mt-5 rounded-2xl bg-accent-soft/70 p-4">
                <p className="flex items-center gap-2 text-[13px] font-medium text-accent-strong">
                  <Icon name="spark" className="h-4 w-4" /> To explore in the interview
                </p>
                <p className="mt-1.5 text-[12.5px] leading-relaxed text-muted">
                  The CV doesn&apos;t mention {gaps.join(", ")}. The interview plan includes a
                  question for each gap.
                </p>
              </div>
            ) : null}
          </Panel>

          <Panel className="p-5 sm:p-6">
            <PanelHeader
              title="Score"
              subtitle="From confirmed ratings and this role's weights"
              action={<ScoreChip score={score} />}
            />
            {c.ratings.length ? (
              <>
                <div className="mt-5 flex items-center gap-4">
                  <ScoreRing value={score.value} size={76} stroke={7} />
                  <div className="text-[12.5px] text-muted">
                    <p>
                      <span className="font-medium text-ink">
                        {c.ratings.filter((r) => r.level !== "not_assessed").length} of{" "}
                        {c.ratings.length}
                      </span>{" "}
                      competencies assessed
                    </p>
                    <p className="mt-0.5">
                      Coverage {Math.round(score.coverage * 100)}% · threshold 60%
                    </p>
                    {score.state === "awaiting_review" ? (
                      <p className="mt-0.5 text-accent-strong">
                        Proposed ratings wait for the interviewer to confirm
                      </p>
                    ) : null}
                  </div>
                </div>
                <ul className="mt-5 space-y-3.5">
                  {c.ratings.map((r, i) => (
                    <li key={r.competency}>
                      <div className="mb-1.5 flex items-center justify-between gap-3 text-[13px]">
                        <span>{r.competency}</span>
                        <span className="text-[12px] text-subtle">
                          {LEVEL_LABEL[r.level]}
                          {r.level !== "not_assessed" ? ` · ${LEVEL_POINTS[r.level]}` : ""} · ×
                          {r.weight}
                        </span>
                      </div>
                      {r.level === "not_assessed" ? (
                        <span className="block h-1.5 rounded-full border border-dashed border-line-strong" />
                      ) : (
                        <Bar value={LEVEL_POINTS[r.level]} tone="aurora" delay={0.1 + i * 0.08} />
                      )}
                    </li>
                  ))}
                </ul>
              </>
            ) : (
              <p className="mt-5 rounded-2xl border border-dashed border-line p-6 text-center text-[13px] text-subtle">
                No interviews yet. The score appears once ratings are confirmed.
              </p>
            )}
          </Panel>

          <Panel className="p-5 sm:p-6">
            <PanelHeader title="Interviews" />
            {interviews.length ? (
              <ul className="mt-4 space-y-2">
                {interviews.map((i) => (
                  <li
                    key={i.id}
                    className="flex items-center gap-3 rounded-2xl border border-line/70 bg-white/70 p-3"
                  >
                    <span className="flex h-10 w-10 items-center justify-center rounded-xl bg-surface">
                      <Icon name={i.mode === "In person" ? "team" : "video"} className="h-4 w-4" />
                    </span>
                    <div className="min-w-0 flex-1 text-[13px]">
                      <p className="font-medium">{i.kind}</p>
                      <p className="text-[12px] text-subtle">
                        {dayLabel(i.dayOffset)} · {i.time} · {i.interviewer}
                      </p>
                    </div>
                    <Pill
                      tone={
                        i.status === "scheduled"
                          ? "blue"
                          : i.status === "awaiting_review"
                            ? "violet"
                            : "green"
                      }
                      dot={false}
                    >
                      {i.status === "scheduled"
                        ? "Scheduled"
                        : i.status === "awaiting_review"
                          ? "Awaiting review"
                          : "Completed"}
                    </Pill>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-3 text-[13px] text-subtle">No interviews scheduled.</p>
            )}
          </Panel>
        </div>
      </div>
    </div>
  );
}
