import { listAssessmentStates, listLatestSessions, stageCountsByRole } from "@ii/database";
import { can } from "@ii/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { AskCopilot } from "@/components/app/ask-copilot";
import {
  BigStat,
  Columns,
  EmptyCell,
  PageIntro,
  Panel,
  PanelHeader,
  Priority,
  RoundButton,
} from "@/components/app/kit";
import { GaugeCard, PipelineMix } from "@/components/app/widgets";
import { Icon } from "@/components/icons";
import { Avatar } from "@/components/marketing/animated/kit";
import { cx } from "@/components/ui";
import { InterviewSchedule } from "@/components/app/interview-schedule";
import { LocalDateTime } from "@/components/app/local-time";
import { prepLabel } from "@/components/app/prep-status";
import { candidateSearch } from "@/lib/links";
import { toBoardInterviews } from "@/lib/views/interviews";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { getScheduleOptions, listInterviewsFor } from "@/server/services/interviews";
import { listRoleCards } from "@/server/services/roles";

export const metadata: Metadata = { title: "Dashboard" };

export default async function DashboardPage({
  params,
}: {
  params: Promise<{ workspace: string }>;
}) {
  const { workspace: slug } = await params;
  const { user, workspace } = await requireWorkspace(slug);
  const base = `/app/${workspace.slug}`;
  const firstName = user.name?.split(" ")[0];

  // Real roles and applications (the dashboard used sample data before the engine existed).
  const pipeline = can(workspace.role, "roles.read")
    ? await withPageWorkspace(workspace, user, async (scope) => {
        const roles = await listRoleCards(scope, workspace.role, { status: "open" });
        const counts = await stageCountsByRole(
          scope,
          roles.map((r) => r.id),
        );
        return { roles, counts };
      })
    : { roles: [], counts: [] };
  const openRoles = pipeline.roles.map((r) => ({
    id: r.id,
    title: r.title,
    type: r.employmentType ?? "Role",
    team: r.team ?? "No team",
  }));
  /** Applications of a role in these stage keys (hired: any stage of kind "hired"). */
  const count = (roleId: string | null, stages: string[]) =>
    pipeline.counts
      .filter(
        (c) =>
          (roleId === null || c.roleId === roleId) &&
          (stages.includes(c.stageKey) || (stages.includes("hired") && c.stageKind === "hired")),
      )
      .reduce((n, c) => n + c.n, 0);
  const applicants = pipeline.counts.reduce((n, c) => n + c.n, 0);
  const hired = count(null, ["hired"]);
  // Interviews from real rows (spec 05 Req 10.7); every workspace role can read its interviews.
  const now = Date.now();
  const iv = can(workspace.role, "interviews.read")
    ? await withPageWorkspace(workspace, user, async (scope) => {
        const upcoming = await listInterviewsFor(scope, workspace.role, {
          status: "scheduled",
          from: new Date(now - 24 * 60 * 60 * 1000).toISOString(),
        });
        const all = await listInterviewsFor(scope, workspace.role, {});
        const sessions = await listLatestSessions(
          scope,
          all.items.filter((v) => v.status !== "scheduled").map((v) => v.id),
        );
        const states = await listAssessmentStates(
          scope,
          sessions.map((x) => x.id),
        );
        const bySession = new Map(
          sessions.flatMap((x) =>
            x.interviewId
              ? [
                  [
                    x.interviewId,
                    {
                      failureCode: x.failureCode,
                      reportApproved: states.get(x.id)?.status === "approved",
                    },
                  ] as const,
                ]
              : [],
          ),
        );
        return {
          upcoming: upcoming.items,
          board: toBoardInterviews(all.items, bySession),
          kinds: (await getScheduleOptions(scope)).roundTypes.map((r) => r.label),
        };
      })
    : { upcoming: [], board: [], kinds: [] };
  const toReview = iv.board.filter(
    (i) => i.status === "awaiting_review" || i.status === "failed",
  ).length;
  // Interviews whose report isn't approved yet (spec 03): the board's Awaiting review tab.
  const awaiting = toReview;
  const schedule = iv.upcoming.map((v) => ({
    id: v.id,
    scheduledAt: v.scheduledAt,
    kind: v.roundLabel,
    title: `${v.roundLabel} with ${v.candidateName}`,
    href: `${base}/interviews/${v.id}`,
  }));
  const next =
    iv.upcoming.find((v) => Date.parse(v.scheduledAt) + v.plannedDurationMin * 60_000 > now) ??
    null;

  const columns = [
    { label: "Applied", short: "Applied", stages: ["applied", "screening"] },
    { label: "Interviewing", short: "Interview", stages: ["interview"] },
    { label: "Assessment", short: "Assess.", stages: ["assessment"] },
    { label: "Offer sent", short: "Offer", stages: ["offer"] },
    { label: "Hired", short: "Hired", stages: ["hired"] },
  ];

  // Real to-dos only: reviews waiting for a person, and the next interview to prepare.
  const reviews = iv.board
    .filter((i) => i.status === "awaiting_review")
    .slice(0, 3)
    .map((i) => ({
      who: i.candidateName,
      what: `Review the ${i.kind.toLowerCase()} interview`,
      meta: <>Report · needs review</>,
      href: i.reviewHref ?? `${base}/interviews/${i.id}`,
      icon: "reports" as const,
    }));
  const todo = [
    ...reviews,
    ...(next
      ? [
          {
            who: next.candidateName,
            what: `Prepare the ${next.roundLabel.toLowerCase()} interview`,
            meta: (
              <>
                {next.prepStatus ? `${prepLabel(next.prepStatus)} · ` : ""}
                <LocalDateTime iso={next.scheduledAt} />
              </>
            ),
            href: `${base}/interviews/${next.id}`,
            icon: "interviews" as const,
          },
        ]
      : []),
  ];

  return (
    <Columns
      intro={
        <PageIntro
          title={firstName ? `Hi, ${firstName}!` : "Hi there!"}
          subtitle="Let's make hiring fair and fast today."
          stats={
            <>
              <BigStat value={openRoles.length} pad={2} label="Open roles" icon="roles" />
              <BigStat value={applicants} label="Applicants" icon="candidates" delay={0.1} />
              <BigStat value={awaiting} pad={2} label="Awaiting review" icon="eye" />
            </>
          }
        />
      }
      rail={
        <>
          {/* Phones: today first, then the to-do list, then Copilot (also in the tab bar). */}
          <Priority rank={3}>
            <AskCopilot base={base} />
          </Priority>
          <Priority rank={1}>
            <InterviewSchedule entries={schedule} kinds={iv.kinds} href={`${base}/interviews`} />
          </Priority>
        </>
      }
    >
      <Panel className="p-5 sm:p-6">
        <PanelHeader
          title="Hiring stages"
          subtitle="Candidates per role and stage"
          action={<RoundButton icon="arrowUpRight" label="Open roles" href={`${base}/roles`} />}
        />
        {openRoles.length === 0 ? (
          <p className="mt-4 text-[13px] text-subtle">
            No open roles yet. Open a role to see its candidates by stage here.
          </p>
        ) : null}
        <ul className="mt-4 space-y-2 md:hidden">
          {openRoles.map((r) => (
            <li key={r.id}>
              <Link
                href={candidateSearch(base, r.title)}
                className="block rounded-[18px] bg-white/80 p-3.5 transition-colors active:bg-white"
              >
                <span className="flex items-start justify-between gap-3">
                  <span className="min-w-0">
                    <span className="block truncate text-[14px] font-medium">{r.title}</span>
                    <span className="mt-0.5 block text-[11.5px] text-subtle">
                      {r.type} • {r.team}
                    </span>
                  </span>
                  <Icon name="arrowUpRight" className="mt-0.5 h-4 w-4 shrink-0 text-subtle" />
                </span>
                <span className="mt-3 grid grid-cols-5 gap-1.5">
                  {columns.map((c) => {
                    const n = count(r.id, c.stages);
                    return (
                      <span
                        key={c.label}
                        className={cx(
                          "rounded-xl px-1 py-2 text-center",
                          n ? "bg-ink/[0.045]" : "bg-ink/[0.02]",
                        )}
                      >
                        <span
                          className={cx(
                            "block text-[15px] leading-none tabular-nums",
                            n ? "font-medium text-ink" : "text-subtle",
                          )}
                        >
                          {n || "–"}
                        </span>
                        <span className="mt-1.5 block truncate text-[10px] text-subtle">
                          {c.short}
                        </span>
                      </span>
                    );
                  })}
                </span>
              </Link>
            </li>
          ))}
        </ul>
        <div
          className={cx(
            "-mx-2 mt-5 hidden overflow-x-auto px-2",
            openRoles.length ? "md:block" : "md:hidden",
          )}
        >
          <div className="min-w-[760px] rounded-[20px] bg-white/70 p-3">
            <div className="grid grid-cols-[1.6fr_repeat(5,1fr)] px-3 pt-1 pb-3 text-[12.5px] text-subtle">
              <span>Role</span>
              {columns.map((c) => (
                <span key={c.label}>{c.label}</span>
              ))}
            </div>
            <ul>
              {openRoles.map((r) => (
                <li
                  key={r.id}
                  className="grid grid-cols-[1.6fr_repeat(5,1fr)] items-center rounded-2xl px-3 py-2.5 transition-colors hover:bg-white"
                >
                  <div className="min-w-0">
                    <p className="truncate text-[14px] font-medium">{r.title}</p>
                    <p className="mt-0.5 text-[11.5px] text-subtle">
                      {r.type} • {r.team}
                    </p>
                  </div>
                  {columns.map((c) => {
                    const n = count(r.id, c.stages);
                    return n ? (
                      <Link
                        key={c.label}
                        href={candidateSearch(base, r.title)}
                        className="flex h-9 w-[86px] items-center justify-between rounded-full border border-line/60 bg-white pr-2 pl-3.5 text-[13px] tabular-nums transition-colors hover:border-line-strong"
                      >
                        {String(n).padStart(2, "0")}
                        <Icon name="chevronDown" className="h-3.5 w-3.5 -rotate-90 text-subtle" />
                      </Link>
                    ) : (
                      <EmptyCell key={c.label} />
                    );
                  })}
                </li>
              ))}
            </ul>
          </div>
        </div>
      </Panel>

      <div className="contents md:grid md:grid-cols-2 md:gap-4 xl:grid-cols-3">
        <PipelineMix
          title="Pipeline"
          items={[
            { label: "Applications", value: applicants, tone: "bg-[#ff8a7a]" },
            { label: "In interviews", value: count(null, ["interview"]), tone: "bg-[#7fd6a6]" },
            { label: "Assessment", value: count(null, ["assessment"]), tone: "bg-[#f5d84a]" },
            { label: "Offers", value: count(null, ["offer"]), tone: "bg-[#8fc2ff]" },
          ]}
        />
        <Panel className="-order-4 p-5 md:order-last md:col-span-2 xl:order-none xl:col-span-1">
          <PanelHeader
            title="Needs your attention"
            subtitle="Drafts wait for a person to confirm"
            action={
              <RoundButton icon="arrowUpRight" label="Open reports" href={`${base}/reports`} />
            }
          />
          {todo.length === 0 ? (
            <p className="mt-4 text-[13px] text-subtle">Nothing waiting for you right now.</p>
          ) : null}
          <ul className="mt-4 space-y-1">
            {todo.map((t) => (
              <li key={t.what}>
                <Link
                  href={t.href}
                  className="group flex items-center gap-3 rounded-2xl px-2 py-2.5 transition-colors hover:bg-white"
                >
                  <Avatar name={t.who} size={36} />
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{t.what}</span>
                    <span className="block truncate text-[11.5px] text-subtle">
                      {t.who} · {t.meta}
                    </span>
                  </span>
                  <span className="flex h-8 w-8 items-center justify-center rounded-full border border-line/70 bg-white text-muted transition-colors group-hover:text-ink">
                    <Icon name={t.icon} className="h-3.5 w-3.5" />
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
        <GaugeCard
          title="Hiring ratio"
          subtitle="Hired out of all applicants"
          value={applicants ? Math.round((hired / applicants) * 100) : 0}
          label="% hired"
          href={`${base}/reports`}
        />
      </div>
    </Columns>
  );
}
