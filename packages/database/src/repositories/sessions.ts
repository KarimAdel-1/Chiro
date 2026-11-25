import { and, asc, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { SessionStatus, WeakSpot } from "@ii/validation";
import type { Scope } from "../context";
import { isUniqueViolation, pgErrorCode } from "../pg-errors";
import {
  interviewConsents,
  interviews,
  jobRoles,
  interviewSessions,
  noticeVersions,
  practicePersonas,
  sessionEvents,
  sessionSpeakers,
  workflowRuns,
  type InterviewConsent,
  type InterviewSession,
  type PracticePersona,
  type SessionEvent,
} from "../schema";

/**
 * Live and practice sessions (spec 06 design "Status machine", "Consent flow"). Every query
 * filters on the scope's workspace as well as RLS. Who may read a session (assignment, D15,
 * practice ownership) is decided in the services.
 */

const wSess = (scope: Scope) => eq(interviewSessions.workspaceId, scope.ctx.workspaceId);

/** SQLSTATE from migration 0013's triggers. */
export const isSessionMoveRefused = (err: unknown) => pgErrorCode(err) === "KV004";
export const isConsentBindRefused = (err: unknown) => pgErrorCode(err) === "KV005";
export const isSuggestionMoveRefused = (err: unknown) => pgErrorCode(err) === "KV006";
export const isSegmentReferenceInvalid = (err: unknown) => pgErrorCode(err) === "KV007";
/** The partial unique index: another session of this interview is running or syncing. */
export const isSessionAlreadyActive = (err: unknown) =>
  isUniqueViolation(err, "interview_sessions_one_active");

/* -------------------------------------------------------------------------------- consents */

export type NewConsent = {
  interviewId: string;
  noticeVersionId: string;
  consentMode: "notice_only" | "explicit_agreement";
  outcome: "confirmed" | "declined";
  candidateAgreement: "agreed" | "declined" | "not_asked";
  recordedBy: string;
};

export async function insertConsent(scope: Scope, c: NewConsent): Promise<InterviewConsent> {
  const [row] = await scope.tx
    .insert(interviewConsents)
    .values({ ...c, workspaceId: scope.ctx.workspaceId })
    .returning();
  return row!;
}

export async function getConsent(scope: Scope, id: string): Promise<InterviewConsent | null> {
  const [row] = await scope.tx
    .select()
    .from(interviewConsents)
    .where(
      and(eq(interviewConsents.workspaceId, scope.ctx.workspaceId), eq(interviewConsents.id, id)),
    );
  return row ?? null;
}

/* -------------------------------------------------------------------------------- sessions */

export const CONSENT_MAX_AGE_MINUTES = 30;

export type StartInterviewSession = {
  interviewId: string;
  consentId: string;
  userId: string;
  captureMode: "video_call" | "in_person";
  appVersion: string;
  device: { os: string; arch: string };
};

/**
 * Bind a confirmed, unbound consent of the same user and interview (younger than 30 minutes) and
 * create the session, moving the interview to `in_progress` (design.md "Consent flow"). Returns
 * `{ error: "CONSENT_REQUIRED" }` when no such consent exists. The partial unique index refuses a
 * second active session (`isSessionAlreadyActive`).
 */
export async function startInterviewSession(
  scope: Scope,
  s: StartInterviewSession,
): Promise<{ session: InterviewSession } | { error: "CONSENT_REQUIRED" }> {
  const [consent] = await scope.tx
    .select()
    .from(interviewConsents)
    .where(
      and(
        eq(interviewConsents.workspaceId, scope.ctx.workspaceId),
        eq(interviewConsents.id, s.consentId),
        eq(interviewConsents.interviewId, s.interviewId),
        eq(interviewConsents.recordedBy, s.userId),
        eq(interviewConsents.outcome, "confirmed"),
        isNull(interviewConsents.sessionId),
        gte(
          interviewConsents.recordedAt,
          sql`now() - make_interval(mins => ${CONSENT_MAX_AGE_MINUTES})`,
        ),
      ),
    )
    .for("update");
  if (!consent) return { error: "CONSENT_REQUIRED" };

  const [notice] = await scope.tx
    .select({ recordingEnabled: noticeVersions.recordingEnabled })
    .from(noticeVersions)
    .where(
      and(
        eq(noticeVersions.workspaceId, scope.ctx.workspaceId),
        eq(noticeVersions.id, consent.noticeVersionId),
      ),
    );
  const [interview] = await scope.tx
    .select({ scheduledAt: interviews.scheduledAt })
    .from(interviews)
    .where(
      and(eq(interviews.workspaceId, scope.ctx.workspaceId), eq(interviews.id, s.interviewId)),
    );

  const [session] = await scope.tx
    .insert(interviewSessions)
    .values({
      workspaceId: scope.ctx.workspaceId,
      kind: "interview",
      interviewId: s.interviewId,
      consentId: consent.id,
      noticeVersionId: consent.noticeVersionId,
      recordingEnabled: notice?.recordingEnabled ?? true,
      startedBy: s.userId,
      captureMode: s.captureMode,
      scheduledStart: interview?.scheduledAt ?? null,
      appVersion: s.appVersion,
      deviceInfo: s.device,
    })
    .returning();
  await scope.tx
    .update(interviewConsents)
    .set({ sessionId: session!.id })
    .where(
      and(
        eq(interviewConsents.workspaceId, scope.ctx.workspaceId),
        eq(interviewConsents.id, consent.id),
        isNull(interviewConsents.sessionId),
      ),
    );
  await scope.tx
    .update(interviews)
    .set({ status: "in_progress", updatedAt: new Date() })
    .where(
      and(eq(interviews.workspaceId, scope.ctx.workspaceId), eq(interviews.id, s.interviewId)),
    );
  return { session: session! };
}

export type StartPracticeSession = {
  userId: string;
  roleId: string;
  rubricVersionId: string | null;
  personaId: string;
  weakSpots: WeakSpot[];
  retentionDays: number;
};

export async function startPracticeSession(
  scope: Scope,
  s: StartPracticeSession,
): Promise<InterviewSession> {
  const [row] = await scope.tx
    .insert(interviewSessions)
    .values({
      workspaceId: scope.ctx.workspaceId,
      kind: "practice",
      recordingEnabled: false,
      practiceRoleId: s.roleId,
      practiceRubricVersionId: s.rubricVersionId,
      practicePersonaId: s.personaId,
      practiceWeakSpots: s.weakSpots,
      startedBy: s.userId,
      captureMode: "browser",
      expiresAt: sql`now() + make_interval(days => ${s.retentionDays})` as unknown as Date,
    })
    .returning();
  return row!;
}

export async function getSession(scope: Scope, id: string): Promise<InterviewSession | null> {
  const [row] = await scope.tx
    .select()
    .from(interviewSessions)
    .where(and(wSess(scope), eq(interviewSessions.id, id)));
  return row ?? null;
}

export async function listSessionsForInterview(
  scope: Scope,
  interviewId: string,
): Promise<InterviewSession[]> {
  return scope.tx
    .select()
    .from(interviewSessions)
    .where(and(wSess(scope), eq(interviewSessions.interviewId, interviewId)))
    .orderBy(desc(interviewSessions.actualStartedAt));
}

const INTERVIEW_STATUS_FOR: Partial<Record<SessionStatus, "syncing" | "completed" | "failed">> = {
  syncing: "syncing",
  completed: "completed",
  failed: "failed",
};

/**
 * The one writer of session moves (design.md "Status machine"). The interview's status moves in
 * the same transaction; the trigger refuses any move not in the table (KV004).
 */
export async function transitionSession(
  scope: Scope,
  sessionId: string,
  to: SessionStatus,
  opts: {
    code?: string | null;
    reason?: "ended" | "abandoned" | "time_limit" | "max_duration" | "access_lost";
  } = {},
): Promise<InterviewSession> {
  const now = new Date();
  const [row] = await scope.tx
    .update(interviewSessions)
    .set({
      status: to,
      updatedAt: now,
      ...(opts.code !== undefined ? { failureCode: opts.code } : {}),
      ...(to === "syncing" || to === "completed"
        ? {
            endedAt: sql`coalesce(${interviewSessions.endedAt}, now())`,
            durationMs: sql`coalesce(${interviewSessions.durationMs},
              (extract(epoch from (now() - ${interviewSessions.actualStartedAt})) * 1000)::int)`,
            endedReason: sql`coalesce(${interviewSessions.endedReason}, ${opts.reason ?? "ended"}::session_ended_reason)`,
          }
        : {}),
    })
    .where(and(wSess(scope), eq(interviewSessions.id, sessionId)))
    .returning();
  if (!row) throw new Error("session not found");
  const interviewStatus = INTERVIEW_STATUS_FOR[to];
  if (row.kind === "interview" && row.interviewId && interviewStatus) {
    await scope.tx
      .update(interviews)
      .set({ status: interviewStatus, updatedAt: now })
      .where(
        and(eq(interviews.workspaceId, scope.ctx.workspaceId), eq(interviews.id, row.interviewId)),
      );
  }
  return row;
}

/** `last_client_at`, at most once per 30 s (the caller throttles too). */
export async function touchSession(scope: Scope, sessionId: string): Promise<void> {
  await scope.tx
    .update(interviewSessions)
    .set({ lastClientAt: new Date() })
    .where(
      and(
        wSess(scope),
        eq(interviewSessions.id, sessionId),
        lt(interviewSessions.lastClientAt, sql`now() - interval '30 seconds'`),
      ),
    );
}

export async function setSessionCopilotRun(
  scope: Scope,
  sessionId: string,
  runId: string | null,
): Promise<void> {
  await scope.tx
    .update(interviewSessions)
    .set({ copilotRunId: runId })
    .where(and(wSess(scope), eq(interviewSessions.id, sessionId)));
}

export async function addSessionCost(scope: Scope, sessionId: string, usd: number): Promise<void> {
  if (!(usd > 0)) return;
  await scope.tx
    .update(interviewSessions)
    .set({ aiCostUsd: sql`${interviewSessions.aiCostUsd} + ${usd}` })
    .where(and(wSess(scope), eq(interviewSessions.id, sessionId)));
}

export async function setRollingSummary(
  scope: Scope,
  sessionId: string,
  summary: string,
  throughSeq: number,
): Promise<void> {
  await scope.tx
    .update(interviewSessions)
    .set({ rollingSummary: summary, summaryThroughSeq: throughSeq })
    .where(and(wSess(scope), eq(interviewSessions.id, sessionId)));
}

export type SessionRecordValues = {
  durationMs: number;
  endedAt: Date;
  screenShareWarningAcknowledged: boolean | null;
  questionsAsked: number;
  finalCoverage: unknown[];
  audioQuality: { warnings: number; codes: string[] };
  record: Record<string, unknown>;
  appVersion: string;
};

/** Store the session record once (idempotent: a second call changes nothing). */
export async function storeSessionRecord(
  scope: Scope,
  sessionId: string,
  v: SessionRecordValues,
): Promise<boolean> {
  const rows = await scope.tx
    .update(interviewSessions)
    .set({
      durationMs: v.durationMs,
      endedAt: v.endedAt,
      screenShareWarningAcknowledged: v.screenShareWarningAcknowledged,
      questionsAsked: v.questionsAsked,
      finalCoverage: v.finalCoverage,
      audioQuality: v.audioQuality,
      record: v.record,
      appVersion: v.appVersion,
      recordSyncedAt: new Date(),
    })
    .where(
      and(
        wSess(scope),
        eq(interviewSessions.id, sessionId),
        isNull(interviewSessions.recordSyncedAt),
      ),
    )
    .returning({ id: interviewSessions.id });
  return rows.length > 0;
}

/* --------------------------------------------------------------------------------- events */

export async function appendSessionEvents(
  scope: Scope,
  sessionId: string,
  events: { seq: number; atMs: number; type: SessionEvent["type"]; code?: string | null }[],
): Promise<number> {
  if (events.length === 0) return 0;
  const rows = await scope.tx
    .insert(sessionEvents)
    .values(
      events.map((e) => ({
        workspaceId: scope.ctx.workspaceId,
        sessionId,
        seq: e.seq,
        atMs: e.atMs,
        type: e.type,
        code: e.code ?? null,
      })),
    )
    .onConflictDoNothing({ target: [sessionEvents.sessionId, sessionEvents.seq] })
    .returning({ id: sessionEvents.id });
  return rows.length;
}

export async function listSessionEvents(scope: Scope, sessionId: string): Promise<SessionEvent[]> {
  return scope.tx
    .select()
    .from(sessionEvents)
    .where(
      and(
        eq(sessionEvents.workspaceId, scope.ctx.workspaceId),
        eq(sessionEvents.sessionId, sessionId),
      ),
    )
    .orderBy(asc(sessionEvents.seq));
}

/* -------------------------------------------------------------------------------- speakers */

export async function setSpeakerRole(
  scope: Scope,
  sessionId: string,
  speaker: string,
  role: "interviewer" | "candidate" | "other",
  setBy: string | null,
): Promise<void> {
  await scope.tx
    .insert(sessionSpeakers)
    .values({ workspaceId: scope.ctx.workspaceId, sessionId, speaker, role, setBy })
    .onConflictDoUpdate({
      target: [sessionSpeakers.sessionId, sessionSpeakers.speaker],
      set: { role, setBy, updatedAt: new Date() },
    });
}

export async function listSpeakers(
  scope: Scope,
  sessionId: string,
): Promise<{ speaker: string; role: "interviewer" | "candidate" | "other" }[]> {
  return scope.tx
    .select({ speaker: sessionSpeakers.speaker, role: sessionSpeakers.role })
    .from(sessionSpeakers)
    .where(
      and(
        eq(sessionSpeakers.workspaceId, scope.ctx.workspaceId),
        eq(sessionSpeakers.sessionId, sessionId),
      ),
    );
}

/* -------------------------------------------------------------------------------- practice */

export type NewPersona = Omit<PracticePersona, "id" | "workspaceId" | "createdAt" | "createdBy"> & {
  createdBy?: string | null;
};

export async function insertPersona(scope: Scope, p: NewPersona): Promise<PracticePersona> {
  const [row] = await scope.tx
    .insert(practicePersonas)
    .values({ ...p, workspaceId: scope.ctx.workspaceId })
    .onConflictDoNothing({
      target: [practicePersonas.workspaceId, practicePersonas.roleId, practicePersonas.name],
    })
    .returning();
  if (row) return row;
  const [existing] = await scope.tx
    .select()
    .from(practicePersonas)
    .where(
      and(
        eq(practicePersonas.workspaceId, scope.ctx.workspaceId),
        eq(practicePersonas.roleId, p.roleId),
        eq(practicePersonas.name, p.name),
      ),
    );
  return existing!;
}

export async function listPersonas(scope: Scope, roleId: string): Promise<PracticePersona[]> {
  return scope.tx
    .select()
    .from(practicePersonas)
    .where(
      and(
        eq(practicePersonas.workspaceId, scope.ctx.workspaceId),
        eq(practicePersonas.roleId, roleId),
      ),
    )
    .orderBy(asc(practicePersonas.name));
}

export async function getPersona(scope: Scope, id: string): Promise<PracticePersona | null> {
  const [row] = await scope.tx
    .select()
    .from(practicePersonas)
    .where(
      and(eq(practicePersonas.workspaceId, scope.ctx.workspaceId), eq(practicePersonas.id, id)),
    );
  return row ?? null;
}

/**
 * Today's practice spend (UTC day): finished sessions' `ai_cost_usd` plus the budgets still
 * reserved by running practice runs (D18 daily cap).
 */
/**
 * Live interview minutes used this calendar month (UTC), for the monthly quota (spec 06 Req 7.1):
 * ended sessions count their duration, running ones the time since they started.
 */
export async function liveMinutesThisMonth(scope: Scope): Promise<number> {
  const [row] = await scope.tx
    .select({
      ms: sql<string>`coalesce(sum(coalesce(${interviewSessions.durationMs}, extract(epoch from (now() - ${interviewSessions.actualStartedAt})) * 1000)), 0)`,
    })
    .from(interviewSessions)
    .where(
      and(
        wSess(scope),
        eq(interviewSessions.kind, "interview"),
        gte(
          interviewSessions.actualStartedAt,
          sql`date_trunc('month', now() at time zone 'utc') at time zone 'utc'`,
        ),
      ),
    );
  return Number(row?.ms ?? 0) / 60_000;
}

export async function practiceSpendToday(scope: Scope): Promise<number> {
  const [row] = await scope.tx
    .select({
      spent: sql<string>`coalesce(sum(${interviewSessions.aiCostUsd}), 0)`,
      reserved: sql<string>`coalesce(sum(${workflowRuns.reservedCostUsd}), 0)`,
    })
    .from(interviewSessions)
    .leftJoin(
      workflowRuns,
      and(
        eq(workflowRuns.workspaceId, interviewSessions.workspaceId),
        eq(workflowRuns.id, interviewSessions.copilotRunId),
      ),
    )
    .where(
      and(
        wSess(scope),
        eq(interviewSessions.kind, "practice"),
        gte(
          interviewSessions.actualStartedAt,
          sql`date_trunc('day', now() at time zone 'utc') at time zone 'utc'`,
        ),
      ),
    );
  return Number(row?.spent ?? 0) + Number(row?.reserved ?? 0);
}

/** Practice sessions past their expiry (practice.purge). */
export async function listExpiredPracticeSessions(scope: Scope, limit = 200): Promise<string[]> {
  const rows = await scope.tx
    .select({ id: interviewSessions.id })
    .from(interviewSessions)
    .where(
      and(
        wSess(scope),
        eq(interviewSessions.kind, "practice"),
        lt(interviewSessions.expiresAt, sql`now()`),
      ),
    )
    .limit(limit);
  return rows.map((r) => r.id);
}

/** Delete sessions with every child row (cascade). Returns how many went. */
export async function deleteSessions(scope: Scope, ids: string[]): Promise<number> {
  if (ids.length === 0) return 0;
  const rows = await scope.tx
    .delete(interviewSessions)
    .where(and(wSess(scope), inArray(interviewSessions.id, ids)))
    .returning({ id: interviewSessions.id });
  return rows.length;
}

/** Interview sessions whose status row changed after `since` (dashboard feed; no text). */
export async function listSessionStatusSince(
  scope: Scope,
  since: Date,
): Promise<
  Pick<InterviewSession, "id" | "interviewId" | "status" | "failureCode" | "updatedAt">[]
> {
  return scope.tx
    .select({
      id: interviewSessions.id,
      interviewId: interviewSessions.interviewId,
      status: interviewSessions.status,
      failureCode: interviewSessions.failureCode,
      updatedAt: interviewSessions.updatedAt,
    })
    .from(interviewSessions)
    .where(
      and(
        wSess(scope),
        eq(interviewSessions.kind, "interview"),
        sql`${interviewSessions.updatedAt} > ${since}`,
      ),
    )
    .orderBy(asc(interviewSessions.updatedAt))
    .limit(200);
}

/** The latest interview session per interview (board labels and the failed reason, Req 26). */
export async function listLatestSessions(
  scope: Scope,
  interviewIds: string[],
): Promise<Pick<InterviewSession, "id" | "interviewId" | "status" | "failureCode">[]> {
  if (!interviewIds.length) return [];
  const rows = await scope.tx
    .select({
      id: interviewSessions.id,
      interviewId: interviewSessions.interviewId,
      status: interviewSessions.status,
      failureCode: interviewSessions.failureCode,
      startedAt: interviewSessions.actualStartedAt,
    })
    .from(interviewSessions)
    .where(
      and(
        wSess(scope),
        eq(interviewSessions.kind, "interview"),
        inArray(interviewSessions.interviewId, interviewIds),
      ),
    )
    .orderBy(desc(interviewSessions.actualStartedAt));
  const seen = new Set<string>();
  return rows
    .filter((r) => r.interviewId && !seen.has(r.interviewId) && seen.add(r.interviewId))
    .map(({ startedAt: _s, ...r }) => r);
}

/**
 * `session.sweep` (design.md "Status machine"): interview sessions with no client contact for
 * `idleMinutes` (still `in_progress`), and sessions stuck in `syncing` for `maxSyncDays`.
 */
export async function listStaleSessions(
  scope: Scope,
  opts: { idleMinutes: number; maxSyncDays: number; practiceMaxMinutes?: number },
): Promise<{ abandoned: string[]; expired: string[]; practiceOverdue: string[] }> {
  const abandoned = await scope.tx
    .select({ id: interviewSessions.id })
    .from(interviewSessions)
    .where(
      and(
        wSess(scope),
        eq(interviewSessions.kind, "interview"),
        eq(interviewSessions.status, "in_progress"),
        lt(interviewSessions.lastClientAt, sql`now() - make_interval(mins => ${opts.idleMinutes})`),
      ),
    );
  const expired = await scope.tx
    .select({ id: interviewSessions.id })
    .from(interviewSessions)
    .where(
      and(
        wSess(scope),
        eq(interviewSessions.status, "syncing"),
        lt(interviewSessions.updatedAt, sql`now() - make_interval(days => ${opts.maxSyncDays})`),
      ),
    );
  // Practice sessions still running past their time limit: the browser left without ending.
  const practiceOverdue = await scope.tx
    .select({ id: interviewSessions.id })
    .from(interviewSessions)
    .where(
      and(
        wSess(scope),
        eq(interviewSessions.kind, "practice"),
        eq(interviewSessions.status, "in_progress"),
        lt(
          interviewSessions.actualStartedAt,
          sql`now() - make_interval(mins => ${opts.practiceMaxMinutes ?? 20})`,
        ),
      ),
    );
  return {
    abandoned: abandoned.map((r) => r.id),
    expired: expired.map((r) => r.id),
    practiceOverdue: practiceOverdue.map((r) => r.id),
  };
}

/**
 * The caller's own practice sessions, newest first (spec 06 Req 33.2: visible only to the user
 * who ran them). For the practice page's "Your practice sessions"; never part of hiring lists.
 */
export async function listMyPracticeSessions(
  scope: Scope,
  userId: string,
  limit = 20,
): Promise<
  {
    id: string;
    status: InterviewSession["status"];
    startedAt: Date;
    durationMs: number | null;
    personaName: string | null;
    roleTitle: string | null;
  }[]
> {
  return scope.tx
    .select({
      id: interviewSessions.id,
      status: interviewSessions.status,
      startedAt: interviewSessions.actualStartedAt,
      durationMs: interviewSessions.durationMs,
      personaName: practicePersonas.name,
      roleTitle: jobRoles.title,
    })
    .from(interviewSessions)
    .leftJoin(
      practicePersonas,
      and(
        eq(practicePersonas.workspaceId, interviewSessions.workspaceId),
        eq(practicePersonas.id, interviewSessions.practicePersonaId),
      ),
    )
    .leftJoin(
      jobRoles,
      and(
        eq(jobRoles.workspaceId, interviewSessions.workspaceId),
        eq(jobRoles.id, interviewSessions.practiceRoleId),
      ),
    )
    .where(
      and(
        wSess(scope),
        eq(interviewSessions.kind, "practice"),
        eq(interviewSessions.startedBy, userId),
      ),
    )
    .orderBy(desc(interviewSessions.actualStartedAt))
    .limit(limit);
}

/**
 * Live runs left open by a realtime process that died (spec 06 D37): sessions no longer
 * `in_progress` whose copilot run is still `running`, ended more than `graceMinutes` ago (a live
 * process finishes its own runs within that time). Their reservation would otherwise count
 * against the workspace's AI limits forever.
 */
export async function listOrphanedLiveRuns(
  scope: Scope,
  graceMinutes: number,
): Promise<{ sessionId: string; runId: string }[]> {
  const rows = await scope.tx
    .select({ sessionId: interviewSessions.id, runId: workflowRuns.id })
    .from(interviewSessions)
    .innerJoin(workflowRuns, eq(workflowRuns.id, interviewSessions.copilotRunId))
    .where(
      and(
        wSess(scope),
        sql`${interviewSessions.status} <> 'in_progress'`,
        eq(workflowRuns.status, "running"),
        lt(interviewSessions.updatedAt, sql`now() - make_interval(mins => ${graceMinutes})`),
      ),
    );
  return rows;
}
