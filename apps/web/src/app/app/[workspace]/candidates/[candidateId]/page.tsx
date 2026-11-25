import { can, isDomainError } from "@ii/shared";
import type { ProfileFact } from "@ii/validation";
import type { Metadata } from "next";
import { getLocale, getTranslations } from "next-intl/server";
import { defaultLabel } from "@/i18n/labels";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { ApplicationsPanel, NoteForm } from "@/components/app/candidate-actions";
import { CandidateInterviews } from "@/components/app/candidate-interviews";
import { CvCoverage } from "@/components/app/cv-coverage";
import { CvPanel } from "@/components/app/cv-panel";
import { LocalDateTime } from "@/components/app/local-time";
import { ScheduleInterviewButton } from "@/components/app/schedule-interview";
import { ProfileReview } from "@/components/app/profile-review";
import { Panel, PanelHeader, Pill, RoundButton, ScoreChip, Tag } from "@/components/app/kit";
import { PermissionDenied } from "@/components/app/permission-denied";
import { StageStepper } from "@/components/app/stage-stepper";
import { TimelineList } from "@/components/app/timeline-list";
import { Icon } from "@/components/icons";
import { Avatar } from "@/components/marketing/animated/kit";
import type { CvAnalysisView } from "@/lib/views/interviews";
import { periodLabel } from "@/lib/views/profile";
import { NOT_SCORED } from "@/lib/views/score";
import { aiEnabled } from "@/server/ai";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { getCandidateDetail } from "@/server/services/candidates";
import { getScheduleOptions, listApplicationInterviews } from "@/server/services/interviews";
import { getCvAnalysis } from "@/server/services/plans";
import { listStagesView } from "@/server/services/pipeline";
import { getRoleDetail } from "@/server/services/roles";
import { getCandidateTimeline } from "@/server/services/timeline";

type Params = Promise<{ workspace: string; candidateId: string }>;
const DAY_MS = 24 * 60 * 60 * 1000;
const dateFmtFor = (locale: string) =>
  new Intl.DateTimeFormat(locale === "en" ? undefined : locale, {
    day: "numeric",
    month: "short",
    year: "numeric",
  });

/** Load once per request (metadata and page share it). Unknown or hidden candidates → 404. */
const load = cache(async (slug: string, candidateId: string) => {
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "candidates.read")) return { denied: true as const };
  if (!/^[0-9a-f-]{36}$/i.test(candidateId)) notFound();
  try {
    return await withPageWorkspace(workspace, user, async (scope) => {
      const candidate = await getCandidateDetail(scope, workspace.role, candidateId);
      // The stepper and requirements follow the application whose stage changed last.
      const primary =
        [...candidate.applications].sort((a, b) =>
          b.stageChangedAt.localeCompare(a.stageChangedAt),
        )[0] ?? null;
      const appIds = candidate.applications.map((a) => a.id);
      const canSchedule = can(workspace.role, "interviews.manage");
      return {
        denied: false as const,
        userId: user.id,
        workspace,
        candidate,
        primary,
        role: primary ? await getRoleDetail(scope, workspace.role, primary.roleId) : null,
        stages: await listStagesView(scope),
        events: await getCandidateTimeline(scope, workspace.role, candidateId),
        interviews: can(workspace.role, "interviews.read")
          ? await listApplicationInterviews(scope, workspace.role, appIds)
          : [],
        // One transaction client: one query at a time.
        analyses: await (async () => {
          const out: Record<string, CvAnalysisView> = {};
          for (const a of candidate.applications) {
            out[a.id] = await getCvAnalysis(scope, workspace.role, a.id);
          }
          return out;
        })(),
        scheduleOptions: canSchedule ? await getScheduleOptions(scope) : null,
      };
    });
  } catch (err) {
    if (isDomainError(err) && err.code === "NOT_FOUND") notFound();
    throw err;
  }
});

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { workspace, candidateId } = await params;
  const data = await load(workspace, candidateId);
  return {
    title: data.denied ? (await getTranslations("candidate"))("title") : data.candidate.fullName,
  };
}

/** A profile fact with where it came from: the CV quote, or who added it (Req 8.9). */
function Fact({
  fact,
  people = {},
  className,
  t,
}: {
  fact: ProfileFact;
  people?: Record<string, string>;
  className?: string;
  t: (key: string, values?: Record<string, string>) => string;
}) {
  const source =
    fact.source.kind === "cv"
      ? t("fromCv", { quote: fact.source.quote })
      : t("addedBy", { name: people[fact.source.by] ?? t("aPerson") });
  return (
    <span title={source} className={className}>
      {fact.text}
    </span>
  );
}

export default async function CandidatePage({ params }: { params: Params }) {
  const { workspace: slug, candidateId } = await params;
  const data = await load(slug, candidateId);
  const t = await getTranslations("candidate");
  const tc = await getTranslations("candidates");
  const td = await getTranslations("defaults");
  const dateFmt = dateFmtFor(await getLocale());
  if (data.denied) return <PermissionDenied what="candidates" />;
  const {
    candidate: c,
    primary,
    role,
    stages,
    events,
    workspace,
    userId,
    interviews,
    analyses,
    scheduleOptions,
  } = data;
  const base = `/app/${slug}`;
  const profile = c.profile;
  const facts = profile?.data;
  const aiUnreviewed = profile?.origin === "ai" && !profile.reviewed;
  const people = profile?.people ?? {};
  const canManage = can(workspace.role, "candidates.manage");
  const canMove = can(workspace.role, "pipeline.move");

  // Stepper: when the primary application reached each stage (latest arrival wins).
  const steps = stages.filter((s) => s.kind !== "closed");
  const dates: Record<string, string> = {};
  if (primary) {
    for (const e of events) {
      if (
        (e.kind === "stage_changed" || e.kind === "application_created") &&
        e.applicationId === primary.id
      ) {
        dates[e.stageId] ??= e.at;
      }
    }
  }
  // Request-time value (server component on a dynamic page): the age of the current stage.
  const now = Date.now();
  const days = primary
    ? Math.max(0, Math.floor((now - new Date(primary.stageChangedAt).getTime()) / DAY_MS))
    : 0;
  const currentStage = primary
    ? { ...primary.stage, position: stages.find((s) => s.id === primary.stage.id)?.position ?? 0 }
    : null;
  // The next scheduled interview that hasn't ended yet (Req 10.7).
  const nextInterview =
    interviews.find(
      (i) =>
        i.status === "scheduled" && Date.parse(i.scheduledAt) + i.plannedDurationMin * 60_000 > now,
    ) ?? null;
  // Applications that can get an interview: an active stage (Req 2.8).
  const schedulable = c.applications
    .filter((a) => a.stage.kind === "active")
    .map((a) => ({ id: a.id, candidateName: c.fullName, roleTitle: a.roleTitle }));
  const canAnalyse = can(workspace.role, "interviews.manage");

  return (
    <div className="mx-auto grid max-w-[1180px] grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex items-center gap-2 text-[13px]">
        <RoundButton
          icon="arrowRight"
          label={t("back")}
          href={`${base}/candidates`}
          className="rotate-180"
        />
        <span className="ms-2 min-w-0 truncate text-subtle">
          <Link href={`${base}/candidates`} className="hover:text-ink">
            {t("candidates")}
          </Link>{" "}
          / <span className="text-ink">{c.fullName}</span>
        </span>
      </div>

      <Panel className="p-5 sm:p-6">
        <div className="flex items-start gap-4 sm:gap-5">
          <Avatar name={c.fullName} size={60} />
          <div className="min-w-0 flex-1">
            <h1 className="text-[24px] leading-tight font-normal tracking-[-0.03em] sm:text-[30px]">
              {c.fullName}
            </h1>
            <p className="mt-1.5 flex flex-wrap gap-x-5 gap-y-1 text-[13px] text-muted">
              {facts?.headline ? (
                <span className="flex items-center gap-1.5">
                  <Icon name="roles" className="h-4 w-4" />{" "}
                  <Fact fact={facts.headline} people={people} t={t} />
                </span>
              ) : null}
              {c.location ? (
                <span className="flex items-center gap-1.5">
                  <Icon name="globe" className="h-4 w-4" /> {c.location}
                </span>
              ) : null}
            </p>
          </div>
        </div>

        <div className="mt-6 flex flex-wrap items-end justify-between gap-5">
          <dl className="grid w-full grid-cols-2 gap-x-6 gap-y-4 text-[13px] sm:w-auto sm:grid-cols-4 sm:gap-x-10">
            <div>
              <dt className="text-[12px] text-subtle">{t("appliedOn")}</dt>
              <dd className="mt-1 font-medium">
                {primary ? dateFmt.format(new Date(primary.createdAt)) : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-subtle">{t("role")}</dt>
              <dd className="mt-1 font-medium">{primary?.roleTitle ?? tc("noRole")}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-subtle">{tc("currentStage")}</dt>
              <dd className="mt-1 font-medium text-accent-strong">
                {primary ? defaultLabel(td, "stage", primary.stage.label) : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-subtle">{tc("nextInterview")}</dt>
              <dd className="mt-1 font-medium">
                {nextInterview ? (
                  <Link href={`${base}/interviews/${nextInterview.id}`} className="hover:underline">
                    {defaultLabel(td, "round", nextInterview.roundLabel)} ·{" "}
                    <LocalDateTime iso={nextInterview.scheduledAt} />
                  </Link>
                ) : (
                  tc("notScheduled")
                )}
              </dd>
            </div>
          </dl>
          <div className="flex w-full gap-2 sm:w-auto [&>*]:flex-1 [&>*]:justify-center sm:[&>*]:flex-none">
            {scheduleOptions && schedulable.length ? (
              <ScheduleInterviewButton
                workspaceId={workspace.workspaceId}
                options={scheduleOptions}
                applications={schedulable}
                currentUserId={userId}
                label={t("schedule")}
                variant="secondary"
              />
            ) : null}
            {c.email ? (
              <a
                href={`mailto:${c.email}`}
                className="flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-[13px] font-medium text-white hover:bg-[#26262c]"
              >
                <Icon name="arrowUpRight" className="h-4 w-4" /> {t("sendEmail")}
              </a>
            ) : null}
          </div>
        </div>

        {primary && currentStage ? (
          <div className="mt-6">
            <StageStepper stages={steps} current={currentStage} dates={dates} days={days} />
          </div>
        ) : null}
      </Panel>

      <div className="grid grid-cols-[minmax(0,1fr)] items-start gap-4 lg:grid-cols-2">
        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          <Panel className="p-5 sm:p-6">
            <PanelHeader
              title={t("about")}
              action={
                <div className="flex flex-wrap items-center justify-end gap-2">
                  {aiUnreviewed ? (
                    <Pill tone="violet" dot={false}>
                      {t("aiUnreviewed")}
                    </Pill>
                  ) : null}
                  {canManage && profile ? (
                    <ProfileReview
                      key={profile.id}
                      workspaceId={workspace.workspaceId}
                      candidateId={c.id}
                      profile={profile.data}
                      version={profile.version}
                      people={people}
                      currentUserId={userId}
                      reviewed={Boolean(profile.reviewed)}
                    />
                  ) : null}
                </div>
              }
            />
            {profile?.reviewed ? (
              <p className="mt-2 text-[12px] text-subtle">
                {t("reviewedBy", {
                  name: people[profile.reviewed.by] ?? t("aMember"),
                  date: dateFmt.format(new Date(profile.reviewed.at)),
                })}
              </p>
            ) : null}
            {facts?.summary ? (
              <p className="mt-3 text-[13.5px] leading-relaxed text-muted">
                <Fact fact={facts.summary} people={people} t={t} />
              </p>
            ) : (
              <p className="mt-3 text-[13px] text-subtle">
                {c.documents.length ? tc("cvPending") : t("uploadCv")}
              </p>
            )}
          </Panel>

          {facts?.experience.length ? (
            <Panel className="p-5 sm:p-6">
              <PanelHeader title={t("experience")} />
              <ol className="mt-5 space-y-6">
                {facts.experience.map((e) => (
                  <li key={e.id} className="flex gap-4">
                    <span className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-line bg-white text-[15px] font-semibold">
                      {e.company.text.slice(0, 1)}
                    </span>
                    <div className="min-w-0">
                      <p className="text-[14px] font-medium">
                        <Fact fact={e.company} people={people} t={t} />
                      </p>
                      <p className="text-[13px] text-muted">
                        <Fact fact={e.title} people={people} t={t} />
                      </p>
                      {periodLabel(e.start, e.end) ? (
                        <p className="mt-0.5 text-[12px] text-subtle">
                          {periodLabel(e.start, e.end)}
                        </p>
                      ) : null}
                      <ul className="mt-2 space-y-1 text-[12.5px] text-muted">
                        {e.points.map((p) => (
                          <li key={p.id} className="flex gap-2">
                            <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-subtle" />
                            <Fact fact={p} people={people} t={t} />
                          </li>
                        ))}
                      </ul>
                    </div>
                  </li>
                ))}
              </ol>
            </Panel>
          ) : null}

          {facts?.skills.length ? (
            <Panel className="p-5 sm:p-6">
              <PanelHeader title={t("skills")} />
              <div className="mt-4 flex flex-wrap gap-2">
                {facts.skills.map((s) => (
                  <Tag key={s.id} className="px-3 py-1.5 text-[12.5px]">
                    <Fact fact={s} people={people} t={t} />
                  </Tag>
                ))}
              </div>
            </Panel>
          ) : null}

          <CvPanel
            workspaceId={workspace.workspaceId}
            candidateId={c.id}
            documents={c.documents}
            canUpload={canManage}
            aiEnabled={aiEnabled()}
          />
        </div>

        <div className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-4">
          <ApplicationsPanel
            base={base}
            workspaceId={workspace.workspaceId}
            candidateName={c.fullName}
            applications={c.applications}
            stages={stages}
            canMove={canMove}
            schedule={scheduleOptions ? { options: scheduleOptions, currentUserId: userId } : null}
          />

          <Panel className="p-5 sm:p-6">
            <div className="flex items-center gap-3">
              <span className="flex h-10 w-10 items-center justify-center rounded-full bg-ink text-white">
                <Icon name="check" className="h-4 w-4" />
              </span>
              <div className="min-w-0">
                <h2 className="text-[17px] font-medium tracking-[-0.01em]">{tc("cvVsReq")}</h2>
                <p className="text-[12px] text-subtle">{role ? role.title : tc("noRole")}</p>
              </div>
            </div>
            {primary && analyses[primary.id] ? (
              <CvCoverage
                workspaceId={workspace.workspaceId}
                applicationId={primary.id}
                initial={analyses[primary.id]!}
                canAnalyse={canAnalyse}
                aiEnabled={aiEnabled()}
              />
            ) : (
              <p className="mt-4 text-[13px] text-subtle">
                {role ? t("noRequirements") : t("applyFirst")}
              </p>
            )}
            {c.applications
              .filter((a) => a.id !== primary?.id)
              .map((a) => (
                <div key={a.id} className="mt-6 border-t border-line/70 pt-5">
                  <p className="text-[13px] font-medium">{a.roleTitle}</p>
                  <CvCoverage
                    workspaceId={workspace.workspaceId}
                    applicationId={a.id}
                    initial={analyses[a.id] ?? null}
                    canAnalyse={canAnalyse}
                    aiEnabled={aiEnabled()}
                  />
                </div>
              ))}
          </Panel>

          <Panel className="p-5 sm:p-6">
            <PanelHeader
              title={t("score")}
              subtitle={t("scoreSub")}
              action={<ScoreChip score={NOT_SCORED} />}
            />
            <p className="mt-5 rounded-2xl border border-dashed border-line p-6 text-center text-[13px] text-subtle">
              {t("scoreEmpty")}
            </p>
          </Panel>

          <Panel className="p-5 sm:p-6">
            <PanelHeader title={t("interviews")} subtitle={t("interviewsSub")} />
            <CandidateInterviews base={base} interviews={interviews} />
          </Panel>

          <Panel className="p-5 sm:p-6">
            <PanelHeader title={t("activity")} />
            <div className="mt-4 grid gap-5">
              <NoteForm workspaceId={workspace.workspaceId} applications={c.applications} />
              <TimelineList events={events} />
            </div>
          </Panel>
        </div>
      </div>
    </div>
  );
}
