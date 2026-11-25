import { getCaptureSettings, listSessionNotes, listSessionsForInterview } from "@ii/database";
import { can, isDomainError } from "@ii/shared";
import type { Metadata } from "next";
import { getTranslations } from "next-intl/server";
import { defaultLabel } from "@/i18n/labels";
import Link from "next/link";
import { notFound } from "next/navigation";
import { cache } from "react";
import { AssessmentCard } from "@/components/app/assessment-card";
import { CopyNoticeLine } from "@/components/app/copy-notice-line";
import { InterviewActions } from "@/components/app/interview-actions";
import { Panel, PanelHeader, Pill, RoundButton } from "@/components/app/kit";
import { LocalDateTime } from "@/components/app/local-time";
import { PermissionDenied } from "@/components/app/permission-denied";
import { PrepPlan } from "@/components/app/prep-plan";
import { SessionPlayer } from "@/components/app/session-player";
import { Icon } from "@/components/icons";
import { Avatar } from "@/components/marketing/animated/kit";
import { aiEnabled } from "@/server/ai";
import { requireWorkspace, withPageWorkspace } from "@/server/auth/session";
import { getInterviewDetail, getScheduleOptions } from "@/server/services/interviews";
import { getSessionView } from "@/server/services/live-sessions";
import { getPlan } from "@/server/services/plans";
import { getSessionAssessment } from "@/server/services/assessments";

type Params = Promise<{ workspace: string; interviewId: string }>;

/** Labels: `interview.status.<key>`. */
const STATUS: Record<string, { tone: "grey" | "violet" | "green" | "red" | "blue" }> = {
  scheduled: { tone: "blue" },
  in_progress: { tone: "violet" },
  syncing: { tone: "violet" },
  completed: { tone: "green" },
  failed: { tone: "red" },
  cancelled: { tone: "grey" },
};
const statusKey = (s: string) => (s in STATUS ? s : "scheduled");
const FAILURE_KEYS = new Set(["UPLOAD_FAILED", "UPLOAD_ABANDONED", "CHECKSUM_MISMATCH"]);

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
        // Spec 06 Req 26.3: the latest session's status and record (no text) for readers.
        session: can(workspace.role, "sessions.read")
          ? await (async () => {
              const [latest] = await listSessionsForInterview(scope, interviewId);
              if (!latest || latest.kind !== "interview") return null;
              const view = await getSessionView(scope, workspace.role, latest.id).catch(() => null);
              if (!view) return null;
              const notes = await listSessionNotes(scope, latest.id);
              return {
                view,
                flags: notes.filter((n) => n.kind === "flag").length,
                notes: notes.filter((n) => n.kind === "note").length,
              };
            })()
          : null,
        // Spec 03: the analysis of the latest finished session.
        assessment: can(workspace.role, "assessments.read")
          ? await (async () => {
              const [latest] = await listSessionsForInterview(scope, interviewId);
              if (!latest || latest.kind !== "interview" || latest.status !== "completed")
                return null;
              return {
                sessionId: latest.id,
                payload: await getSessionAssessment(scope, workspace.role, latest.id).catch(
                  () => null,
                ),
              };
            })()
          : null,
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
      ? (await getTranslations("interview"))("title")
      : `${data.detail.interview.roundLabel} · ${data.detail.context.candidateName}`,
  };
}

export default async function InterviewPrepPage({ params }: { params: Params }) {
  const { workspace: slug, interviewId } = await params;
  const data = await load(slug, interviewId);
  const t = await getTranslations("interview");
  const tb = await getTranslations("board");
  const td = await getTranslations("defaults");
  if (data.denied) return <PermissionDenied what="interviews" />;
  const { workspace, detail, plan, options, notice, session, assessment } = data;
  const { interview: i, context } = detail;
  const base = `/app/${slug}`;
  const role = workspace.role;
  const canManage = can(role, "interviews.manage");
  const cancelled = i.status === "cancelled";
  const status = STATUS[statusKey(i.status)]!;
  // Owners and recruiters can open the candidate; interviewers only through this page (D9).
  const candidateHref = can(role, "candidates.read") ? `${base}/candidates/${i.candidateId}` : null;

  return (
    <div className="mx-auto grid max-w-[1180px] grid-cols-[minmax(0,1fr)] gap-4">
      <div className="flex items-center gap-2 text-[13px]">
        <RoundButton
          icon="arrowRight"
          label={t("back")}
          href={`${base}/interviews`}
          className="rotate-180"
        />
        <span className="ms-2 min-w-0 truncate text-subtle">
          <Link href={`${base}/interviews`} className="hover:text-ink">
            {t("interviews")}
          </Link>{" "}
          / <span className="text-ink">{context.candidateName}</span>
        </span>
      </div>

      <Panel className="p-5 sm:p-6">
        <div className="flex items-start gap-4 sm:gap-5">
          <Avatar name={context.candidateName} size={60} />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <Pill tone={status.tone}>{t(`status.${statusKey(i.status)}`)}</Pill>
            </div>
            <h1 className="mt-2 text-[24px] leading-tight font-normal tracking-[-0.03em] sm:text-[30px]">
              {t.rich("roundWith", {
                round: defaultLabel(td, "round", i.roundLabel),
                name: () =>
                  candidateHref ? (
                    <Link href={candidateHref} className="hover:underline">
                      {context.candidateName}
                    </Link>
                  ) : (
                    context.candidateName
                  ),
              })}
            </h1>
            <p className="mt-1.5 text-[13px] text-muted">{context.roleTitle}</p>
          </div>
        </div>

        <dl className="mt-6 grid grid-cols-2 gap-x-6 gap-y-4 text-[13px] sm:grid-cols-4 sm:gap-x-10">
          <div className="min-w-0">
            <dt className="text-[12px] text-subtle">{t("when")}</dt>
            <dd className="mt-1 font-medium">
              <LocalDateTime iso={i.scheduledAt} />
            </dd>
          </div>
          <div>
            <dt className="text-[12px] text-subtle">{t("duration")}</dt>
            <dd className="mt-1 font-medium">{tb("minutes", { n: i.plannedDurationMin })}</dd>
          </div>
          <div className="min-w-0">
            <dt className="text-[12px] text-subtle">{t("interviewers")}</dt>
            <dd
              className={
                i.interviewers.length ? "mt-1 font-medium" : "mt-1 font-medium text-warning"
              }
            >
              {i.interviewers.length
                ? i.interviewers.map((p) => p.name).join(", ")
                : canManage
                  ? tb("noInterviewer")
                  : "—"}
            </dd>
          </div>
          <div>
            <dt className="text-[12px] text-subtle">{t("rubric")}</dt>
            <dd className="mt-1 font-medium">{t("version", { v: context.rubricVersion })}</dd>
          </div>
        </dl>
        {i.note ? (
          <p className="mt-5 rounded-2xl bg-white/80 p-4 text-[13px] leading-relaxed text-muted">
            {i.note}
          </p>
        ) : null}

        <div className="mt-6 flex flex-wrap items-center gap-2">
          {i.status === "scheduled" || i.status === "in_progress" ? (
            <span className="flex flex-wrap items-center gap-2">
              {can(role, "sessions.run") ? (
                <a
                  href={`${base}/interviews/${i.id}/launch`}
                  target="_blank"
                  rel="noopener"
                  className="flex h-10 items-center gap-2 rounded-full bg-ink px-4 text-[13px] font-medium text-white hover:bg-[#26262c]"
                >
                  <Icon name="desktop" className="h-4 w-4" />
                  {i.status === "in_progress" ? t("openInKiviro") : t("startInKiviro")}
                </a>
              ) : null}
              <span className="text-[12px] text-subtle">{t("opensApp")}</span>
              {notice ? <CopyNoticeLine line={notice.line} version={notice.version} /> : null}
            </span>
          ) : cancelled ? (
            <p className="text-[13px] text-subtle">{t("cancelled")}</p>
          ) : notice ? (
            <CopyNoticeLine line={notice.line} version={notice.version} />
          ) : null}
          {options ? (
            <span className="flex flex-wrap gap-2 sm:ms-auto">
              <InterviewActions
                workspaceId={workspace.workspaceId}
                interview={i}
                options={options}
              />
            </span>
          ) : null}
        </div>
      </Panel>

      {session ? (
        <Panel className="scroll-mt-24 p-5 sm:p-6" id="session">
          <PanelHeader
            title={t("session")}
            subtitle={
              session.view.captureMode === "video_call"
                ? tb("videoCall")
                : session.view.captureMode === "in_person"
                  ? tb("inPerson")
                  : undefined
            }
            action={
              <Pill tone={STATUS[statusKey(session.view.status)]!.tone}>
                {t(`status.${statusKey(session.view.status)}`)}
              </Pill>
            }
          />
          <dl className="mt-5 grid grid-cols-2 gap-x-6 gap-y-4 text-[13px] sm:grid-cols-4">
            <div>
              <dt className="text-[12px] text-subtle">{t("started")}</dt>
              <dd className="mt-1 font-medium">
                <LocalDateTime iso={session.view.startedAt} />
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-subtle">{t("length")}</dt>
              <dd className="mt-1 font-medium">
                {session.view.durationMs !== null
                  ? tb("minutes", { n: Math.max(1, Math.round(session.view.durationMs / 60_000)) })
                  : "—"}
              </dd>
            </div>
            <div>
              <dt className="text-[12px] text-subtle">{t("questionsAsked")}</dt>
              <dd className="mt-1 font-medium">{session.view.questionsAsked ?? 0}</dd>
            </div>
            <div>
              <dt className="text-[12px] text-subtle">{t("flagsNotes")}</dt>
              <dd className="mt-1 font-medium">
                {t("flags", { n: session.flags })} · {t("notes", { n: session.notes })}
              </dd>
            </div>
          </dl>
          {session.view.consent ? (
            <p className="mt-5 rounded-2xl bg-white/80 p-4 text-[13px] leading-relaxed text-muted">
              {t.rich(
                session.view.consent.mode === "explicit_agreement"
                  ? "consentAgreed"
                  : "consentTold",
                {
                  who: session.view.consent.recordedBy,
                  v: session.view.consent.noticeVersion,
                  when: () => <LocalDateTime iso={session.view.consent!.recordedAt} />,
                },
              )}{" "}
              {session.view.recordingEnabled ? t("recorded") : t("notRecorded")}
            </p>
          ) : null}
          {session.view.status === "failed" ? (
            <p className="mt-4 text-[13px] text-danger">
              {tb(
                `failure.${FAILURE_KEYS.has(session.view.failureCode ?? "") ? session.view.failureCode : "default"}`,
              )}{" "}
              {t("retryHint")}
            </p>
          ) : null}
          {session.view.status === "in_progress" || session.view.status === "syncing" ? (
            <a
              href={`${base}/interviews/${i.id}/launch`}
              target="_blank"
              rel="noopener"
              className="mt-4 inline-flex h-10 items-center gap-2 rounded-full border border-line px-4 text-[13px] font-medium hover:bg-surface"
            >
              <Icon name="desktop" className="h-4 w-4" /> {t("openInDesktop")}
            </a>
          ) : null}
          {can(role, "recordings.play") &&
          (session.view.status === "completed" || session.view.status === "syncing") ? (
            <div className="mt-6">
              <SessionPlayer
                workspaceId={workspace.workspaceId}
                sessionId={session.view.id}
                candidateName={context.candidateName}
              />
            </div>
          ) : null}
        </Panel>
      ) : null}

      {assessment?.payload ? (
        <AssessmentCard
          workspaceId={workspace.workspaceId}
          sessionId={assessment.sessionId}
          reviewHref={`${base}/interviews/${i.id}/review`}
          initial={assessment.payload}
        />
      ) : null}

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
          <PanelHeader title={t("plan")} />
          <p className="mt-3 text-[13px] text-subtle">{t("planForInterviewers")}</p>
        </Panel>
      )}
    </div>
  );
}
