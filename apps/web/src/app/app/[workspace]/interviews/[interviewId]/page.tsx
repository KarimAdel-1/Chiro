import { getCaptureSettings } from "@ii/database";
import { can, isDomainError } from "@ii/shared";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { CopyNoticeLine } from "@/components/app/copy-notice-line";
import { InterviewActions } from "@/components/app/interview-actions";
import { Panel, PanelHeader, Pill, RoundButton } from "@/components/app/kit";
import { LocalDateTime } from "@/components/app/local-time";
import { PermissionDenied } from "@/components/app/permission-denied";
import { PrepPlan } from "@/components/app/prep-plan";
import { Icon } from "@/components/icons";
import { Avatar } from "@/components/marketing/animated/kit";
import { aiEnabled } from "@/server/ai";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { getInterviewDetail, getScheduleOptions } from "@/server/services/interviews";
import { getPlan } from "@/server/services/plans";

type Params = Promise<{ workspace: string; interviewId: string }>;

const STATUS: Record<
  string,
  { label: string; tone: "grey" | "violet" | "green" | "red" | "blue" }
> = {
  scheduled: { label: "Scheduled", tone: "blue" },
  in_progress: { label: "In progress", tone: "violet" },
  syncing: { label: "Syncing", tone: "violet" },
  completed: { label: "Completed", tone: "green" },
  failed: { label: "Failed", tone: "red" },
  cancelled: { label: "Cancelled", tone: "grey" },
};

/**
 * Interview prep page (spec 05 Req 10.4, D3, D9): the briefing header for everyone who can see
 * the interview, and the plan for plan readers only. Hiring managers see "The plan is for
 * interviewers". Interviewers get no links to the Candidates or Roles screens.
 */
const load = cache(async (slug: string, interviewId: string) => {
  const { user, workspace } = await requireWorkspace(slug);
  if (!can(workspace.role, "interviews.read")) return { denied: true as const };
  if (!/^[0-9a-f-]{36}$/i.test(interviewId)) notFound();
  try {
    return await withPageWorkspace(workspace, user, async (scope) => {
      const detail = await getInterviewDetail(scope, workspace.role, interviewId);
      const plan = detail.planVisible
        ? await getPlan(scope, workspace.role, interviewId)
        : ({ planVisible: false } as const);
      return {
        denied: false as const,
        workspace,
        detail,
        plan,
        options: can(workspace.role, "interviews.manage") ? await getScheduleOptions(scope) : null,
        // The invitation line of the current notice (spec 06 task 18.3), for people who send
        // invitations or run the session. Hiring managers don't get it.
        notice:
          can(workspace.role, "interviews.manage") || can(workspace.role, "sessions.run")
            ? (({ notice: n }) => ({ line: n.invitationLine, version: n.version }))(
                await getCaptureSettings(scope),
              )
            : null,
      };
    });
  } catch (err) {
    if (isDomainError(err) && err.code === "NOT_FOUND") notFound();
    throw err;
  }
});

export async function generateMetadata({ params }: { params: Params }): Promise<Metadata> {
  const { workspace, interviewId } = await params;
  const data = await load(workspace, interviewId);
  return {
    title: data.denied
      ? "Interview"
      : `${data.detail.interview.roundLabel} · ${data.detail.context.candidateName}`,
  };
}

export default async function InterviewPrepPage({ params }: { params: Params }) {
  const { workspace: slug, interviewId } = await params;
  const data = await load(slug, interviewId);
  if (data.denied) return <PermissionDenied what="interviews" />;
  const { workspace, detail, plan, options, notice } = data;
  const { interview: i, context } = detail;
  const base = `/app/${slug}`;
  const role = workspace.role;
  const canManage = can(role, "interviews.manage");
  const cancelled = i.status === "cancelled";
  const status = STATUS[i.status] ?? STATUS.scheduled!;
  // Owners and recruiters can open the candidate; interviewers only through this page (D9).
  const candidateHref = can(role, "candidates.read") ? `${base}/candidates/${i.candidateId}` : null;

  return (
    <div className="mx-auto grid max-w-[1180px] grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex items-center gap-2 text-[13px]">
        <RoundButton
          icon="arrowRight"
          label="Back"
          href={`${base}/interviews`}
          className="rotate-180"
        />
        <span className="ml-2 min-w-0 truncate text-subtle">
          <Link href={`${base}/interviews`} className="hover:text-ink">
            Interviews
          </Link>{" "}
          / <span className="text-ink">{context.candidateName}</span>
        </span>
      </div>

      <Panel className="p-5 sm:p-6">
        <div className="flex items-start gap-4 sm:gap-5">
          <Avatar name={context.candidateName} size={60} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone={status.tone}>{status.label}</Pill>
            </div>
            <h1 className="mt-2 text-[24px] leading-tight font-normal tracking-[-0.03em] sm:text-[30px]">
              {i.roundLabel} with{" "}
              {candidateHref ? (
                <Link href={candidateHref} className="hover:underline">
                  {context.candidateName}
                </Link>
              ) : (
                context.candidateName
              )}
            </h1>
            <p className="mt-1.5 text-[13px] text-muted">{context.roleTitle}</p>
          </div>
        </div>

        <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 text-[13px] sm:grid-cols-4 sm:gap-x-10">
          <div className="min-w-0">
            <dt className="text-[12px] text-subtle">When</dt>
            <dd className="mt-1 font-medium">
              <LocalDateTime iso={i.scheduledAt} />
            </dd>
          </div>
          <div>
            <dt className="text-[12px] text-subtle">Planned duration</dt>
            <dd className="mt-1 font-medium">{i.plannedDurationMin} min</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[12px] text-subtle">Interviewers</dt>
            <dd
              className={
                i.interviewers.length ? "mt-1 font-medium" : "mt-1 font-medium text-warning"
              }
            >
              {i.interviewers.length
                ? i.interviewers.map((p) => p.name).join(", ")
                : canManage
                  ? "No interviewer assigned"
                  : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-[12px] text-subtle">Rubric</dt>
            <dd className="mt-1 font-medium">Version {context.rubricVersion}</dd>
          </div>
        </dl>
        {i.note ? (
          <p className="mt-5 rounded-2xl bg-white/80 p-4 text-[13px] leading-relaxed text-muted">
            {i.note}
          </p>
        ) : null}

        <div className="mt-6 flex flex-wrap items-center gap-2">
          {!cancelled ? (
            <span className="flex flex-wrap items-center gap-2">
              <button
                type="button"
                disabled
                title="Available in the desktop app"
                className="flex h-10 cursor-not-allowed items-center gap-2 rounded-full bg-ink px-4 text-[13px] font-medium text-white opacity-50"
              >
                <Icon name="desktop" className="h-4 w-4" /> Start live session
              </button>
              <span className="text-[12px] text-subtle">Available in the desktop app</span>
              {notice ? <CopyNoticeLine line={notice.line} version={notice.version} /> : null}
            </span>
          ) : (
            <p className="text-[13px] text-subtle">
              This interview was cancelled. Its plan stays here for reference.
            </p>
          )}
          {options ? (
            <span className="flex flex-wrap gap-2 sm:ml-auto">
              <InterviewActions
                workspaceId={workspace.workspaceId}
                interview={i}
                options={options}
              />
            </span>
          ) : null}
        </div>
      </Panel>

      {plan.planVisible ? (
        <PrepPlan
          workspaceId={workspace.workspaceId}
          interviewId={i.id}
          initial={plan}
          context={context}
          canEdit={can(role, "plans.edit") && !cancelled}
          aiEnabled={aiEnabled()}
        />
      ) : (
        <Panel className="p-5 sm:p-6">
          <PanelHeader title="Interview plan" />
          <p className="mt-3 text-[13px] text-subtle">
            The plan is for interviewers. You see when the interview is and who runs it.
          </p>
        </Panel>
      )}
    </div>
  );
}
