import "server-only";
import {
  cancelInterview,
  deleteInterview,
  deleteWorkflowRunsForInput,
  getApplication,
  getCandidate,
  getDocument,
  getPlanForInterview,
  getProfile,
  getRole,
  getRoundType,
  getRubricVersion,
  getStage,
  insertInterview,
  insertPlan,
  listCompetencies,
  listCandidateRows,
  listInterviews,
  listMembers,
  listParticipants,
  listRequirements,
  listRoundTypes,
  listRubricVersions,
  lockRubricVersions,
  recordAudit,
  setParticipants,
  updateInterview,
  updateRubricVersion,
  type Application,
  type Interview,
  type InterviewCursor,
  type JobRequirement,
  type RubricCompetency,
  type Scope,
} from "@ii/database";
import { errors, type Role } from "@ii/shared";
import {
  CandidateProfileData,
  JOBS,
  type InterviewListQuery,
  type PrepStatusView,
  type ProfileFact,
  type ScheduleInterview,
  type UpdateInterview,
} from "@ii/validation";
import type {
  InterviewContextView,
  InterviewCvView,
  InterviewDetailView,
  InterviewListView,
  InterviewView,
  SchedulableApplicationView,
  ScheduleOptionsView,
} from "@/lib/views/interviews";
import { aiEnabled } from "../ai";
import { enqueue } from "../jobs";
import { requireVisibleApplication } from "./applications";
import { visibleRoleIds } from "./visibility";
import { canReadPlanAs, interviewViewer, requireInterview } from "./interview-access";
import { prepStatusFor } from "./prep-status";

/**
 * Interviews (spec 05 Req 2, 3, 15): schedule, reschedule, assign, cancel, delete, and the
 * interview payload with the context its source chips need. Visibility is `interviewViewer`
 * (D2): owners and recruiters see all, interviewers their own, hiring managers their roles'.
 * This spec writes only `scheduled` and `cancelled`; spec 06 writes the other statuses.
 * Nothing here changes an application's stage (Req 2.8): stage moves stay human-only.
 * Audit metadata holds IDs and counts only, never names or note text (Req 2.7, 12.4).
 */

export const INTERVIEW_PAGE_SIZE = 50;

/** Roles that can be assigned as interviewers (D2): hiring managers can't. */
const CAN_INTERVIEW: readonly Role[] = ["owner", "recruiter", "interviewer"];

/* ------------------------------------------------------------------------------- cursor */

function encodeCursor(c: InterviewCursor): string {
  return Buffer.from(JSON.stringify({ t: c.scheduledAt.toISOString(), id: c.id })).toString(
    "base64url",
  );
}

function decodeCursor(raw: string): InterviewCursor {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as {
      t?: unknown;
      id?: unknown;
    };
    const scheduledAt = new Date(String(parsed.t));
    const id = String(parsed.id);
    if (Number.isNaN(scheduledAt.getTime()) || !/^[0-9a-f-]{36}$/i.test(id)) {
      throw new Error("bad cursor");
    }
    return { scheduledAt, id };
  } catch {
    throw errors.validation({
      in: "query",
      issues: [{ path: "cursor", message: "Invalid cursor" }],
    });
  }
}

/* -------------------------------------------------------------------------------- views */

type RowRefs = { candidateId: string; roleId: string };

async function toViews(
  scope: Scope,
  role: Role,
  rows: (Interview & RowRefs)[],
): Promise<InterviewView[]> {
  const ids = rows.map((r) => r.id);
  const participants = await listParticipants(scope, ids);
  const labels = new Map((await listRoundTypes(scope)).map((r) => [r.key, r.label]));
  const readPlan = canReadPlanAs(role);
  const views: InterviewView[] = [];
  // Names through the interview (D9): interviewers see only their interviews' candidate and role.
  const candidateNames = new Map<string, string>();
  const roleTitles = new Map<string, string>();
  // One transaction client: queries run one after another.
  for (const r of rows) {
    if (!candidateNames.has(r.candidateId)) {
      candidateNames.set(r.candidateId, (await getCandidate(scope, r.candidateId))?.fullName ?? "");
    }
    if (!roleTitles.has(r.roleId)) {
      roleTitles.set(r.roleId, (await getRole(scope, r.roleId))?.title ?? "");
    }
    let prepStatus: PrepStatusView | null = null;
    if (readPlan)
      prepStatus = await prepStatusFor(scope, r.id, await getPlanForInterview(scope, r.id));
    views.push({
      id: r.id,
      applicationId: r.applicationId,
      candidateId: r.candidateId,
      candidateName: candidateNames.get(r.candidateId) ?? "",
      roleId: r.roleId,
      roleTitle: roleTitles.get(r.roleId) ?? "",
      rubricVersionId: r.rubricVersionId,
      roundType: r.roundType,
      roundLabel: labels.get(r.roundType) ?? r.roundType,
      scheduledAt: r.scheduledAt.toISOString(),
      plannedDurationMin: r.plannedDurationMin,
      status: r.status,
      note: r.note,
      interviewers: participants
        .filter((p) => p.interviewId === r.id)
        .map((p) => ({ userId: p.userId, name: p.displayName ?? p.email })),
      prepStatus,
      createdAt: r.createdAt.toISOString(),
      updatedAt: r.updatedAt.toISOString(),
    });
  }
  return views;
}

async function applicationOf(scope: Scope, interview: Interview): Promise<Application> {
  const application = await getApplication(scope, interview.applicationId);
  if (!application) throw errors.notFound("Interview");
  return application;
}

async function viewOf(scope: Scope, role: Role, interview: Interview): Promise<InterviewView> {
  const application = await applicationOf(scope, interview);
  const [view] = await toViews(scope, role, [
    { ...interview, candidateId: application.candidateId, roleId: application.jobRoleId },
  ]);
  return view!;
}

/* ------------------------------------------------------------------------------ context */

export type LoadedContext = {
  application: Application;
  view: InterviewContextView;
  requirements: JobRequirement[];
  competencies: RubricCompetency[];
};

/**
 * What the interview cites (Req 15.1, D9): candidate name, role title, the role's requirements
 * and the competencies (with anchors) of the interview's rubric version. Read through the
 * interview, so interviewers need no Candidates or Roles access.
 */
export async function loadInterviewContext(
  scope: Scope,
  interview: Interview,
): Promise<LoadedContext> {
  const application = await applicationOf(scope, interview);
  const candidate = await getCandidate(scope, application.candidateId);
  const roleRow = await getRole(scope, application.jobRoleId);
  const requirements = await listRequirements(scope, application.jobRoleId);
  const version = await getRubricVersion(scope, application.jobRoleId, interview.rubricVersionId);
  const competencies = version ? await listCompetencies(scope, [version.id]) : [];
  return {
    application,
    requirements,
    competencies,
    view: {
      candidateName: candidate?.fullName ?? "",
      roleTitle: roleRow?.title ?? "",
      rubricVersion: version?.version ?? 0,
      requirements: requirements.map((r) => ({ id: r.id, text: r.text, priority: r.priority })),
      competencies: competencies.map((c) => ({
        id: c.id,
        name: c.name,
        description: c.description,
        anchors: c.anchors,
      })),
    },
  };
}

/* -------------------------------------------------------------------------------- reads */

export async function listInterviewsFor(
  scope: Scope,
  role: Role,
  query: InterviewListQuery,
): Promise<InterviewListView> {
  const viewer = await interviewViewer(scope, role);
  const rows = await listInterviews(scope, viewer, {
    status: query.status,
    roleId: query.roleId,
    applicationIds: query.applicationId ? [query.applicationId] : undefined,
    from: query.from ? new Date(query.from) : undefined,
    to: query.to ? new Date(query.to) : undefined,
    after: query.cursor ? decodeCursor(query.cursor) : undefined,
    limit: INTERVIEW_PAGE_SIZE + 1,
  });
  const page = rows.slice(0, INTERVIEW_PAGE_SIZE);
  const last = page.at(-1);
  return {
    items: await toViews(
      scope,
      role,
      page.map((r) => ({ ...r, roleId: r.jobRoleId })),
    ),
    nextCursor:
      rows.length > INTERVIEW_PAGE_SIZE && last
        ? encodeCursor({ scheduledAt: last.scheduledAt, id: last.id })
        : null,
  };
}

export async function getInterviewDetail(
  scope: Scope,
  role: Role,
  interviewId: string,
): Promise<InterviewDetailView> {
  const { interview, canReadPlan } = await requireInterview(scope, role, interviewId);
  const context = await loadInterviewContext(scope, interview);
  const [view] = await toViews(scope, role, [
    {
      ...interview,
      candidateId: context.application.candidateId,
      roleId: context.application.jobRoleId,
    },
  ]);
  return { interview: view!, planVisible: canReadPlan, context: context.view };
}

/**
 * Every interview of these applications the viewer may see, cancelled ones included (the
 * candidate profile's Interviews panel, Req 10.2), soonest first.
 */
export async function listApplicationInterviews(
  scope: Scope,
  role: Role,
  applicationIds: string[],
): Promise<InterviewView[]> {
  if (applicationIds.length === 0) return [];
  const rows = await listInterviews(scope, await interviewViewer(scope, role), {
    applicationIds,
    includeCancelled: true,
    limit: 200,
  });
  return toViews(
    scope,
    role,
    rows.map((r) => ({ ...r, roleId: r.jobRoleId })),
  );
}

/** What the "Schedule interview" dialog offers (Req 2.1, D1, D2). */
export async function getScheduleOptions(scope: Scope): Promise<ScheduleOptionsView> {
  const roundTypes = await listRoundTypes(scope);
  const members = await listMembers(scope);
  return {
    roundTypes: roundTypes.map((r) => ({
      key: r.key,
      label: r.label,
      defaultDurationMin: r.defaultDurationMin,
    })),
    interviewers: members.flatMap((m) =>
      m.role === "hiring_manager"
        ? []
        : [{ userId: m.userId, name: m.displayName ?? m.email, role: m.role }],
    ),
  };
}

/** Applications in an active stage on the viewer's roles: what can be scheduled (Req 2.8). */
export async function listSchedulableApplications(
  scope: Scope,
  role: Role,
): Promise<SchedulableApplicationView[]> {
  const { rows } = await listCandidateRows(scope, {
    visibleIds: await visibleRoleIds(scope, role),
    limit: 500,
    offset: 0,
  });
  return rows.flatMap((r) =>
    r.applicationId && r.stageKind === "active"
      ? [{ id: r.applicationId, candidateName: r.fullName, roleTitle: r.roleTitle ?? "" }]
      : [],
  );
}

/* ------------------------------------------------------------------------------- writes */

function fieldError(path: string, message: string): never {
  throw errors.validation({ in: "body", issues: [{ path, message }] });
}

/** Assigned interviewers must be members who can interview (D2); others read as not found. */
async function checkInterviewers(scope: Scope, userIds: string[]): Promise<void> {
  const roles = new Map((await listMembers(scope)).map((m) => [m.userId, m.role]));
  for (const id of userIds) {
    const r = roles.get(id);
    if (!r) throw errors.notFound("Member");
    if (!CAN_INTERVIEW.includes(r)) {
      fieldError("interviewerIds", "Hiring managers can't be assigned as interviewers");
    }
  }
}

async function activeRoundType(scope: Scope, key: string) {
  const roundType = await getRoundType(scope, key);
  if (!roundType) fieldError("roundType", "Choose one of the workspace's round types");
  return roundType;
}

/**
 * Schedule (Req 2.1, 2.2, 2.8, 4.1, D8): the role's latest published rubric version, locked in
 * this transaction; refused when the application's stage isn't active. The plan row (revision 1)
 * is created with the interview, and with AI on the `interview.prep.start` job is enqueued in the
 * same transaction (a rollback leaves no job). The application's stage never changes here.
 */
export async function scheduleInterview(
  scope: Scope,
  role: Role,
  input: ScheduleInterview,
): Promise<{ interview: InterviewView; prepStatus: PrepStatusView }> {
  const userId = scope.ctx.userId;
  if (!userId) throw errors.unauthenticated();
  const application = await requireVisibleApplication(scope, role, input.applicationId, {
    forUpdate: true,
  });
  const stage = await getStage(scope, application.stageId);
  if (!stage || stage.kind !== "active") throw errors.applicationClosed();
  const roundType = await activeRoundType(scope, input.roundType);
  await checkInterviewers(scope, input.interviewerIds);

  // Serialise against a new version or a publish on the same role, then lock the version used.
  await lockRubricVersions(scope, application.jobRoleId);
  const version = (await listRubricVersions(scope, application.jobRoleId)).find(
    (v) => v.status === "published",
  );
  if (!version) throw errors.noPublishedRubric();
  if (!version.lockedAt) await updateRubricVersion(scope, version.id, { lockedAt: new Date() });

  const interview = await insertInterview(scope, {
    applicationId: application.id,
    rubricVersionId: version.id,
    roundType: roundType.key,
    scheduledAt: new Date(input.scheduledAt),
    plannedDurationMin: input.plannedDurationMin ?? roundType.defaultDurationMin,
    note: input.note ?? null,
    createdBy: userId,
    interviewerIds: input.interviewerIds,
  });
  const plan = await insertPlan(scope, {
    interviewId: interview.id,
    applicationId: application.id,
    questionCount: input.plan?.questionCount,
    mixTechnicalPct: input.plan?.mixTechnicalPct,
  });
  const queued = aiEnabled();
  if (queued) {
    await enqueue(scope, JOBS.interviewPrepStart, {
      workspaceId: scope.ctx.workspaceId,
      interviewId: interview.id,
    });
  }
  await recordAudit(scope, {
    action: "interview.scheduled",
    resourceType: "interview",
    resourceId: interview.id,
    metadata: {
      applicationId: application.id,
      // Not `rubricVersionId`: audit keys may not contain "cv" (FORBIDDEN_METADATA_KEY).
      versionId: version.id,
      roundType: roundType.key,
      interviewerIds: input.interviewerIds,
      prepQueued: queued,
    },
  });
  const view = await viewOf(scope, role, interview);
  return {
    interview: view,
    prepStatus: queued
      ? { status: "queued", updatedAt: plan.createdAt.toISOString() }
      : (view.prepStatus ?? { status: "none", updatedAt: plan.createdAt.toISOString() }),
  };
}

/** A change is allowed only while the interview is `scheduled` (Req 2.5, D10). */
function assertChangeable(interview: Interview): void {
  if (interview.status === "cancelled") throw errors.interviewCancelled();
  if (interview.status !== "scheduled") throw errors.interviewStarted();
}

/** Reschedule or reassign (Req 2.5). The rubric version can't be changed (unknown field). */
export async function updateInterviewDetails(
  scope: Scope,
  role: Role,
  interviewId: string,
  input: UpdateInterview,
): Promise<InterviewView> {
  const { interview } = await requireInterview(scope, role, interviewId, { forUpdate: true });
  assertChangeable(interview);
  const fields: Parameters<typeof updateInterview>[2] = {};
  if (input.roundType !== undefined) {
    fields.roundType = (await activeRoundType(scope, input.roundType)).key;
  }
  if (input.scheduledAt !== undefined) fields.scheduledAt = new Date(input.scheduledAt);
  if (input.plannedDurationMin !== undefined) fields.plannedDurationMin = input.plannedDurationMin;
  if (input.note !== undefined) fields.note = input.note;
  let added = 0;
  let removed = 0;
  if (input.interviewerIds !== undefined) {
    await checkInterviewers(scope, input.interviewerIds);
    const changed = await setParticipants(scope, interviewId, input.interviewerIds);
    added = changed.added.length;
    removed = changed.removed.length;
  }
  const row = await updateInterview(scope, interviewId, fields);
  if (!row) throw errors.notFound("Interview");
  await recordAudit(scope, {
    action: "interview.updated",
    resourceType: "interview",
    resourceId: interviewId,
    metadata: {
      fields: Object.keys(input).sort(),
      interviewersAdded: added,
      interviewersRemoved: removed,
    },
  });
  return viewOf(scope, role, row);
}

/** Cancel (D10): final, and the plan stays readable. Only a `scheduled` interview can be. */
export async function cancelInterviewById(
  scope: Scope,
  role: Role,
  interviewId: string,
): Promise<InterviewView> {
  const { interview } = await requireInterview(scope, role, interviewId, { forUpdate: true });
  assertChangeable(interview);
  const row = await cancelInterview(scope, interviewId);
  if (!row) throw errors.notFound("Interview");
  await recordAudit(scope, {
    action: "interview.cancelled",
    resourceType: "interview",
    resourceId: interviewId,
    metadata: { applicationId: interview.applicationId },
  });
  return viewOf(scope, role, row);
}

/**
 * Delete a `scheduled` or `cancelled` interview (Req 12.3) with its participants, plan and items
 * (cascade). Its prep runs go first, in the same transaction: they aren't linked by FK and their
 * checkpoints can hold CV facts and question text.
 */
export async function removeInterview(
  scope: Scope,
  role: Role,
  interviewId: string,
): Promise<void> {
  const { interview } = await requireInterview(scope, role, interviewId, { forUpdate: true });
  if (interview.status !== "scheduled" && interview.status !== "cancelled") {
    throw errors.interviewStarted();
  }
  const runs = await deleteWorkflowRunsForInput(scope, "interviewId", [interviewId]);
  if (!(await deleteInterview(scope, interviewId))) throw errors.notFound("Interview");
  await recordAudit(scope, {
    action: "interview.deleted",
    resourceType: "interview",
    resourceId: interviewId,
    metadata: { applicationId: interview.applicationId, status: interview.status, runs },
  });
}

/* ----------------------------------------------------------------------------- CV route */

function factSpans(data: CandidateProfileData): InterviewCvView["facts"] {
  const all: ProfileFact[] = [
    ...(data.headline ? [data.headline] : []),
    ...(data.summary ? [data.summary] : []),
    ...data.skills,
    ...data.experience.flatMap((e) => [e.company, e.title, ...e.points]),
    ...data.education.flatMap((e) => [
      e.institution,
      ...(e.qualification ? [e.qualification] : []),
    ]),
    ...data.claims,
  ];
  const seen = new Set<string>();
  return all.flatMap((f) => {
    if (f.source.kind !== "cv" || seen.has(f.id)) return [];
    seen.add(f.id);
    return [{ id: f.id, charStart: f.source.charStart, charEnd: f.source.charEnd }];
  });
}

/**
 * The CV text and fact spans of the profile the plan read (Req 15.2, D9), for plan readers only:
 * anyone else gets 404. No storage key, file URL or download. 409 `NO_PROFILE` without one.
 */
export async function getInterviewCv(
  scope: Scope,
  role: Role,
  interviewId: string,
): Promise<InterviewCvView> {
  const { canReadPlan } = await requireInterview(scope, role, interviewId);
  if (!canReadPlan) throw errors.notFound("Interview");
  const plan = await getPlanForInterview(scope, interviewId);
  const profile = plan?.profileId ? await getProfile(scope, plan.profileId) : null;
  const document = profile?.documentId ? await getDocument(scope, profile.documentId) : null;
  const parsed = profile ? CandidateProfileData.safeParse(profile.data) : null;
  if (!profile || !document?.extractedText || !parsed?.success) throw errors.noProfile();
  await recordAudit(scope, {
    action: "interview.cv_viewed",
    resourceType: "interview",
    resourceId: interviewId,
    metadata: { profileId: profile.id, documentId: document.id },
  });
  return {
    text: document.extractedText,
    facts: factSpans(parsed.data),
    profileVersion: profile.version,
  };
}
