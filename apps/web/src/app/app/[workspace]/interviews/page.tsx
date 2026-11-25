import { can } from "@ii/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { InterviewBoard } from "@/components/app/interview-board";
import { InterviewSchedule } from "@/components/app/interview-schedule";
import { BigStat, Columns, PageIntro, Panel, Pill, Priority } from "@/components/app/kit";
import { LocalDateTime } from "@/components/app/local-time";
import { PermissionDenied } from "@/components/app/permission-denied";
import { ScheduleInterviewButton } from "@/components/app/schedule-interview";
import { DesktopAppCard } from "@/components/app/widgets";
import { Icon } from "@/components/icons";
import { Avatar } from "@/components/marketing/animated/kit";
import { listAssessmentStates, listLatestSessions } from "@ii/database";
import { toBoardInterviews, type InterviewView } from "@/lib/views/interviews";
import { getEnv } from "@/server/env";
import { realtimeUrl } from "@/server/realtime-url";
import { getDesktopPresence } from "@/server/services/desktop-auth";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { canReadPlanAs } from "@/server/services/interview-access";
import {
  getInterviewDetail,
  getScheduleOptions,
  listInterviewsFor,
  listSchedulableApplications,
} from "@/server/services/interviews";
import { getPlan } from "@/server/services/plans";

export const metadata: Metadata = { title: "Interviews" };

const HOUR = 60 * 60 * 1000;
const DAY = 24 * HOUR;

export default async function InterviewsPage({
  params,
  searchParams,
}: {
  params: Promise<{ workspace: string }>;
  searchParams: Promise<{ schedule?: string }>;
}) {
  const { workspace: slug } = await params;
  // `?schedule=1` (the top bar's "Schedule interview") opens the form straight away.
  const openSchedule = (await searchParams).schedule === "1";
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "interviews.read")) return <PermissionDenied what="interviews" />;
  const base = `/app/${slug}`;
  const role = workspace.role;
  const canManage = can(role, "interviews.manage");
  const readPlan = canReadPlanAs(role);
  // Request-time clock (dynamic page): what is upcoming, and today's counts.
  const now = Date.now();

  const data = await withPageWorkspace(workspace, user, async (scope) => {
    const upcoming = await listInterviewsFor(scope, role, {
      status: "scheduled",
      from: new Date(now - DAY).toISOString(),
    });
    // Everything after `scheduled` (spec 06 writes those): live, to review, done, failed.
    const others = (await listInterviewsFor(scope, role, {})).items.filter(
      (v) => v.status !== "scheduled",
    );
    const views: InterviewView[] = [...upcoming.items, ...others];
    // Spec 06: the latest session of interviews past `scheduled`, for the failed reason.
    const sessions = await listLatestSessions(
      scope,
      others.map((v) => v.id),
    );
    const next =
      upcoming.items.find((v) => Date.parse(v.scheduledAt) + v.plannedDurationMin * 60_000 > now) ??
      null;
    const detail = next ? await getInterviewDetail(scope, role, next.id) : null;
    const plan = next && readPlan ? await getPlan(scope, role, next.id) : null;
    const options = await getScheduleOptions(scope);
    // Spec 03: an approved report moves the interview from Awaiting review to Completed.
    const states = await listAssessmentStates(
      scope,
      sessions.map((s) => s.id),
    );
    return {
      views,
      sessions: new Map(
        sessions.flatMap((s) =>
          s.interviewId
            ? [
                [
                  s.interviewId,
                  {
                    failureCode: s.failureCode,
                    reportApproved: states.get(s.id)?.status === "approved",
                  },
                ] as const,
              ]
            : [],
        ),
      ),
      next,
      detail,
      plan: plan?.planVisible ? plan : null,
      roundLabels: options.roundTypes.map((r) => r.label),
      options: canManage ? options : null,
      applications: canManage ? await listSchedulableApplications(scope, role) : [],
    };
  });

  const board = toBoardInterviews(data.views, data.sessions);
  const inDays = (from: number, to: number) =>
    data.views.filter((v) => {
      const t = Date.parse(v.scheduledAt);
      return v.status === "scheduled" && t >= from && t < to;
    }).length;
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const today = inDays(startOfToday.getTime(), startOfToday.getTime() + DAY);
  const week = inDays(startOfToday.getTime(), startOfToday.getTime() + 7 * DAY);
  const toReview = board.filter(
    (i) => i.status === "awaiting_review" || i.status === "failed",
  ).length;

  const next = data.next;
  const requirements = new Map(
    (data.detail?.context.requirements ?? []).map((r) => [r.id, r.text]),
  );
  const claims = data.plan?.plan.claims ?? [];
  const gaps = (data.plan?.plan.gaps ?? []).flatMap((g) => {
    const t = requirements.get(g.requirementId);
    return t ? [t] : [];
  });

  return (
    <Columns
      rail={
        <>
          <DesktopAppCard
            downloadUrl={getEnv().DESKTOP_DOWNLOAD_URL ?? null}
            presence={await getDesktopPresence(user.authProviderId).catch(() => null)}
          />
          <Priority desktopOnly>
            <InterviewSchedule
              kinds={data.roundLabels}
              entries={data.views
                .filter((v) => v.status === "scheduled")
                .map((v) => ({
                  id: v.id,
                  scheduledAt: v.scheduledAt,
                  kind: v.roundLabel,
                  title: `${v.roundLabel} with ${v.candidateName}`,
                  href: `${base}/interviews/${v.id}`,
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
            <BigStat value={today} pad={2} label="Today" icon="calendar" />
            <BigStat value={week} pad={2} label="This week" icon="interviews" />
            <BigStat value={toReview} pad={2} label="To review" icon="eye" />
          </>
        }
      />

      <div className="flex flex-wrap justify-end gap-2">
        {can(role, "practice.run") ? (
          <Link
            href={`${base}/interviews/practice`}
            className="flex h-10 items-center gap-2 rounded-full border border-line/70 bg-white px-4 text-[13px] font-medium text-ink transition-colors hover:bg-surface"
          >
            <Icon name="spark" className="h-4 w-4" />
            Practice interview
          </Link>
        ) : null}
        {data.options ? (
          <ScheduleInterviewButton
            workspaceId={workspace.workspaceId}
            options={data.options}
            applications={data.applications}
            currentUserId={user.id}
            initialOpen={openSchedule}
          />
        ) : null}
      </div>

      {/* Next up: briefing at a glance */}
      {next ? (
        <Panel className="relative isolate overflow-hidden p-5 sm:p-6">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="flex min-w-0 items-center gap-4">
              <Avatar name={next.candidateName} size={56} />
              <div className="min-w-0">
                <p className="flex items-center gap-2 text-[12px] text-accent-strong">
                  <span className="h-2 w-2 animate-pulse-soft rounded-full bg-accent" />
                  Next up · <LocalDateTime iso={next.scheduledAt} />
                </p>
                <h2 className="mt-1 text-[22px] font-normal tracking-[-0.02em]">
                  {next.roundLabel} with {next.candidateName}
                </h2>
                <p className="text-[13px] text-muted">
                  {next.roleTitle} · {next.plannedDurationMin} min
                  {next.interviewers.length === 0 && canManage ? (
                    <span className="text-warning"> · No interviewer assigned</span>
                  ) : null}
                </p>
              </div>
            </div>
            <div className="flex w-full gap-2 sm:w-auto [&>*]:flex-1 [&>*]:justify-center sm:[&>*]:flex-none">
              <Link
                href={`${base}/interviews/${next.id}`}
                className="flex h-10 items-center rounded-full border border-line bg-white px-4 text-[13px] font-medium hover:bg-surface"
              >
                Open briefing
              </Link>
              <button
                type="button"
                disabled
                title="Available in the desktop app"
                className="flex h-10 cursor-not-allowed items-center gap-2 rounded-full bg-ink px-4 text-[13px] font-medium text-white opacity-50"
              >
                <Icon name="desktop" className="h-4 w-4 shrink-0" />
                <span className="whitespace-nowrap sm:hidden">Desktop app</span>
                <span className="hidden whitespace-nowrap sm:inline">Start in desktop app</span>
              </button>
            </div>
          </div>
          {readPlan ? (
            <div className="mt-6 grid gap-3 md:grid-cols-2">
              <div className="min-w-0 rounded-2xl bg-white/80 p-4">
                <p className="text-[12px] text-subtle">Claims to verify</p>
                {claims.length ? (
                  <ul className="mt-2 space-y-1.5 text-[13px] leading-relaxed">
                    {claims.slice(0, 2).map((c) => (
                      <li key={c.factId}>&ldquo;{c.sources[0]?.quote}&rdquo;</li>
                    ))}
                  </ul>
                ) : (
                  <p className="mt-2 text-[13px] text-subtle">
                    {data.plan?.plan.profileId === null && data.plan.plan.generatedAt
                      ? "No CV analysis."
                      : "None yet. They appear once the plan is ready."}
                  </p>
                )}
              </div>
              <div className="min-w-0 rounded-2xl bg-white/80 p-4">
                <p className="text-[12px] text-subtle">Gaps to explore</p>
                {gaps.length ? (
                  <div className="mt-2 flex flex-wrap gap-1.5">
                    {gaps.slice(0, 4).map((g) => (
                      <Pill key={g} tone="amber" dot={false} className="max-w-full truncate">
                        {g}
                      </Pill>
                    ))}
                  </div>
                ) : (
                  <p className="mt-2 text-[13px] text-subtle">
                    {data.plan?.plan.generatedAt ? "No gaps found in the CV." : "None yet."}
                  </p>
                )}
              </div>
            </div>
          ) : (
            <p className="mt-6 rounded-2xl bg-white/80 p-4 text-[13px] text-subtle">
              The plan is for interviewers.
            </p>
          )}
        </Panel>
      ) : (
        <Panel className="p-5 sm:p-6">
          <p className="text-[12px] text-subtle">Next up</p>
          <p className="mt-1 text-[15px]">No upcoming interviews.</p>
          <p className="mt-1 text-[13px] text-subtle">
            {canManage
              ? "Schedule one from here or from a candidate's profile."
              : "Interviews assigned to you appear here."}
          </p>
        </Panel>
      )}

      <InterviewBoard
        base={base}
        interviews={board}
        showUnassigned={canManage}
        realtimeUrl={realtimeUrl()}
        workspaceId={workspace.workspaceId}
      />
    </Columns>
  );
}
