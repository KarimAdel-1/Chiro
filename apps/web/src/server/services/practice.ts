import "server-only";
import {
  getCaptureSettings,
  getPersona,
  getRole,
  getSession,
  listInterviews,
  listPersonas,
  listRoles,
  listRubricVersions,
  listSegments,
  practiceSpendToday,
  recordAudit,
  startPracticeSession,
  transitionSession,
  type InterviewSession,
  type PracticePersona,
  type Scope,
} from "@ii/database";
import {
  errors,
  isLimitedToAssignedInterviews,
  PRACTICE_LIMIT_SECONDS,
  type Role,
} from "@ii/shared";
import {
  aiMode,
  JOBS,
  type PersonaView,
  type PracticeSessionView,
  type StartPracticeBody,
} from "@ii/validation";
import { getEnv } from "../env";
import { enqueue } from "../jobs";
import { visibleRoleIds } from "./visibility";

/**
 * Practice interviews (spec 06 Req 30–34, D17, D18). A practice session has no interview,
 * application or candidate, so no hiring list can reach it; only the user who ran it can read
 * it. Personas are fictional; no route takes a candidate, a document or a file.
 */

/** Roles this member may practise for: interviewers, the roles of their assigned interviews. */
export async function practiceRoleIds(scope: Scope, role: Role): Promise<string[] | null> {
  if (isLimitedToAssignedInterviews(role)) {
    const userId = scope.ctx.userId;
    if (!userId) return [];
    const rows = await listInterviews(
      scope,
      { kind: "participant", userId },
      { limit: 500, includeCancelled: false },
    );
    return [...new Set(rows.map((r) => r.jobRoleId))];
  }
  return visibleRoleIds(scope, role);
}

async function requirePracticeRole(scope: Scope, role: Role, roleId: string) {
  const allowed = await practiceRoleIds(scope, role);
  if (allowed !== null && !allowed.includes(roleId)) throw errors.notFound("Role");
  const r = await getRole(scope, roleId);
  if (!r) throw errors.notFound("Role");
  return r;
}

type Fact = { text?: string } | undefined;
const textOf = (f: unknown) => (f && typeof f === "object" ? ((f as Fact)?.text ?? "") : "");
const list = (v: unknown): unknown[] => (Array.isArray(v) ? v : []);
const str = (v: unknown) => (typeof v === "string" && v ? v : null);

/** A persona's stored profile as a one-page CV; older personas simply have fewer sections. */
export function personaCv(profile: Record<string, unknown>): PersonaView["cv"] {
  return {
    headline: textOf(profile.headline),
    summary: textOf(profile.summary),
    experience: list(profile.experience).map((raw) => {
      const e = raw as Record<string, unknown>;
      return {
        company: textOf(e.company),
        title: textOf(e.title),
        start: str(e.start),
        end: str(e.end),
        points: list(e.points).map(textOf).filter(Boolean),
      };
    }),
    education: list(profile.education).map((raw) => {
      const e = raw as Record<string, unknown>;
      return {
        institution: textOf(e.institution),
        qualification: textOf(e.qualification) || null,
        start: str(e.start),
        end: str(e.end),
      };
    }),
    skills: list(profile.skills).map(textOf).filter(Boolean),
    languages: list(profile.languages).flatMap((raw) => {
      const l = raw as Record<string, unknown>;
      return typeof l.name === "string" ? [{ name: l.name, level: String(l.level ?? "") }] : [];
    }),
    certificates: list(profile.certificates).map(textOf).filter(Boolean),
  };
}

export function toPersonaView(p: PracticePersona): PersonaView {
  return {
    id: p.id,
    roleId: p.roleId,
    name: p.name,
    seniority: p.seniority,
    background: p.background,
    strengths: p.strengths,
    gaps: p.gaps,
    origin: p.origin,
    cv: personaCv(p.profile),
  };
}

export async function listPracticeRoles(scope: Scope, role: Role) {
  const allowed = await practiceRoleIds(scope, role);
  const roles = await listRoles(scope, { visibleIds: allowed });
  return roles.map((r) => ({ id: r.id, title: r.title }));
}

export async function listPracticePersonas(
  scope: Scope,
  role: Role,
  roleId: string,
): Promise<PersonaView[]> {
  await requirePracticeRole(scope, role, roleId);
  return (await listPersonas(scope, roleId)).map(toPersonaView);
}

/** Practice needs AI (live or fake); off → AI_NOT_CONFIGURED (Req 30.7). */
export function practiceAvailable(): boolean {
  return aiMode(getEnv()) !== "off";
}

export async function startPractice(
  scope: Scope,
  role: Role,
  body: StartPracticeBody,
): Promise<InterviewSession> {
  const userId = scope.ctx.userId;
  if (!userId) throw errors.unauthenticated();
  await requirePracticeRole(scope, role, body.roleId);
  const persona = await getPersona(scope, body.personaId);
  if (!persona || persona.roleId !== body.roleId) throw errors.notFound("Persona");
  if (!practiceAvailable()) throw errors.aiNotConfigured();
  const settings = await getCaptureSettings(scope);
  // D18: today's spend plus this session's cap must stay within the daily cap.
  if (
    (await practiceSpendToday(scope)) + settings.practiceSessionCapUsd >
    settings.practiceDailyCapUsd
  )
    throw errors.practiceLimitReached();
  const published = (await listRubricVersions(scope, body.roleId)).find(
    (v) => v.status === "published",
  );
  const session = await startPracticeSession(scope, {
    userId,
    roleId: body.roleId,
    rubricVersionId: published?.id ?? null,
    personaId: persona.id,
    weakSpots: body.weakSpots,
    retentionDays: settings.practiceRetentionDays,
  });
  await recordAudit(scope, {
    action: "practice.session_started",
    resourceType: "session",
    resourceId: session.id,
    metadata: { weakSpots: body.weakSpots.length },
  });
  return session;
}

/** The caller's own practice session, else NOT_FOUND (Req 33.2). */
export async function requireOwnPractice(
  scope: Scope,
  sessionId: string,
): Promise<InterviewSession> {
  const s = await getSession(scope, sessionId);
  if (!s || s.kind !== "practice" || s.startedBy !== scope.ctx.userId)
    throw errors.notFound("Practice session");
  return s;
}

export async function endPractice(scope: Scope, sessionId: string): Promise<InterviewSession> {
  const s = await requireOwnPractice(scope, sessionId);
  if (s.status !== "in_progress") return s;
  const ended = await transitionSession(scope, s.id, "completed", { reason: "ended" });
  await recordAudit(scope, {
    action: "practice.session_ended",
    resourceType: "session",
    resourceId: s.id,
  });
  // Spec 03 D13/D15: the practice review. Starting a practice works in fake mode too, so ending
  // one must queue its review there as well (not only wait for the 5-minute sweep).
  if (practiceAvailable())
    await enqueue(scope, JOBS.assessmentStart, {
      workspaceId: scope.ctx.workspaceId,
      sessionId: s.id,
    });
  return ended;
}

export async function getPracticeSessionView(
  scope: Scope,
  sessionId: string,
): Promise<PracticeSessionView> {
  const s = await requireOwnPractice(scope, sessionId);
  const persona = s.practicePersonaId ? await getPersona(scope, s.practicePersonaId) : null;
  const role = s.practiceRoleId ? await getRole(scope, s.practiceRoleId) : null;
  if (!persona || !role) throw errors.notFound("Practice session");
  const segments = await listSegments(scope, s.id);
  return {
    id: s.id,
    roleId: role.id,
    roleTitle: role.title,
    persona: toPersonaView(persona),
    weakSpots: s.practiceWeakSpots ?? [],
    status: s.status,
    startedAt: s.actualStartedAt.toISOString(),
    endedAt: s.endedAt?.toISOString() ?? null,
    expiresAt: s.expiresAt?.toISOString() ?? null,
    limitSeconds: PRACTICE_LIMIT_SECONDS,
    transcript: segments.map((g) => ({
      id: g.id,
      speaker: g.channel === "synthetic" ? ("candidate" as const) : ("interviewer" as const),
      startMs: g.startMs,
      text: g.text,
      scripted: false,
    })),
    // Spec 03's analysis isn't registered yet (Req 32.3).
    review: "unavailable",
  };
}
