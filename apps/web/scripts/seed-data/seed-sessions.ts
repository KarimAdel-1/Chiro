import {
  addNote,
  getCaptureSettings,
  insertConsent,
  insertInterview,
  insertPlan,
  insertSegment,
  listRequirements,
  schema,
  startInterviewSession,
  storeSessionRecord,
  transitionSession,
  type Scope,
} from "@ii/database";
import { and, asc, eq, sql } from "drizzle-orm";

/**
 * One finished interview session for the demo workspace (spec 06 task 27): a fictional
 * screening round from yesterday with a synthetic transcript, a flag, a note and the session
 * record, so the dashboard shows a completed session and its playback page without a desktop
 * app. Transcript only: the demo has no recorded audio. Idempotent: the session record carries
 * `{ seeded: true }`.
 */

const NOTE = "Finished demo session with a synthetic transcript.";

const LINES: { channel: "mic" | "system"; text: string }[] = [
  {
    channel: "mic",
    text: "Thanks for joining. Could you start with the checkout service you worked on?",
  },
  {
    channel: "system",
    text: "Sure. I led the checkout service team for about two years, five engineers in total.",
  },
  { channel: "mic", text: "What was the hardest outage you handled there?" },
  {
    channel: "system",
    text: "A payment provider timed out during a sale. We added a circuit breaker and a retry queue.",
  },
  { channel: "mic", text: "How did you know the fix worked?" },
  {
    channel: "system",
    text: "We load tested at three times the peak and watched the error rate stay flat for a week.",
  },
];

export async function seedFinishedSession(
  scope: Scope,
  people: { interviewerId: string; recruiterId: string },
): Promise<number> {
  const ws = scope.ctx.workspaceId;
  const [done] = await scope.tx
    .select({ id: schema.interviews.id, applicationId: schema.interviews.applicationId })
    .from(schema.interviewSessions)
    .innerJoin(
      schema.interviews,
      and(
        eq(schema.interviews.workspaceId, schema.interviewSessions.workspaceId),
        eq(schema.interviews.id, schema.interviewSessions.interviewId),
      ),
    )
    .where(
      and(
        eq(schema.interviewSessions.workspaceId, ws),
        sql`${schema.interviewSessions.record} @> '{"seeded": true}'::jsonb`,
      ),
    )
    .limit(1);
  if (done) {
    // Seeds before 17 Nov 2026 left this interview without its (empty) plan; every scheduled
    // interview has one, and the interview page needs it.
    const [plan] = await scope.tx
      .select({ id: schema.interviewPlans.id })
      .from(schema.interviewPlans)
      .where(eq(schema.interviewPlans.interviewId, done.id));
    if (!plan) await insertPlan(scope, { interviewId: done.id, applicationId: done.applicationId });
    // The first version of this seed started the session "now" and showed a marker in the
    // note; tidy both.
    await scope.tx
      .update(schema.interviewSessions)
      .set({
        actualStartedAt: sql`(select scheduled_at from interviews where id = ${done.id}) + interval '2 minutes'`,
      })
      .where(
        and(
          eq(schema.interviewSessions.interviewId, done.id),
          sql`${schema.interviewSessions.record} @> '{"seeded": true}'::jsonb`,
        ),
      );
    await scope.tx
      .update(schema.interviews)
      .set({ note: NOTE })
      .where(
        and(
          eq(schema.interviews.id, done.id),
          sql`${schema.interviews.note} like '[seed-session]%'`,
        ),
      );
    return 0;
  }

  // Reuse a seeded interview's application and rubric version: the first screening round that
  // wasn't cancelled, so every database gets the same finished interview.
  const [base] = await scope.tx
    .select()
    .from(schema.interviews)
    .where(eq(schema.interviews.workspaceId, ws))
    .orderBy(
      sql`${schema.interviews.roundType} <> 'screening'`,
      sql`${schema.interviews.status} = 'cancelled'`,
      asc(schema.interviews.scheduledAt),
    )
    .limit(1);
  if (!base) return 0;

  const scheduledAt = new Date(Date.now() - 26 * 3_600_000);
  const interview = await insertInterview(scope, {
    applicationId: base.applicationId,
    rubricVersionId: base.rubricVersionId,
    roundType: base.roundType,
    scheduledAt,
    plannedDurationMin: 45,
    note: NOTE,
    createdBy: people.recruiterId,
    interviewerIds: [people.interviewerId],
  });
  // Like scheduling: every interview has a plan row (this one stays empty: "No plan yet").
  await insertPlan(scope, { interviewId: interview.id, applicationId: interview.applicationId });
  const { notice } = await getCaptureSettings(scope);
  const consent = await insertConsent(scope, {
    interviewId: interview.id,
    noticeVersionId: notice.id,
    consentMode: notice.consentMode,
    outcome: "confirmed",
    candidateAgreement: notice.consentMode === "explicit_agreement" ? "agreed" : "not_asked",
    recordedBy: people.interviewerId,
  });
  const started = await startInterviewSession(scope, {
    interviewId: interview.id,
    consentId: consent.id,
    userId: people.interviewerId,
    captureMode: "video_call",
    appVersion: "0.1.0",
    device: { os: "win32", arch: "x64" },
  });
  if ("error" in started) throw new Error(`seed: ${started.error}`);
  const session = started.session;
  await scope.tx
    .update(schema.interviewSessions)
    // Transcript only, and started when it was scheduled (the demo has no recorded audio).
    .set({ recordingEnabled: false, actualStartedAt: new Date(scheduledAt.getTime() + 2 * 60_000) })
    .where(eq(schema.interviewSessions.id, session.id));

  let at = 2_000;
  for (const [i, l] of LINES.entries()) {
    const len = 2_500 + l.text.length * 55;
    await insertSegment(scope, session.id, {
      seq: i + 1,
      channel: l.channel,
      speaker: l.channel === "system" ? "system" : "interviewer",
      startMs: at,
      endMs: at + len,
      text: l.text,
    });
    at += len + 1_500;
  }
  await addNote(scope, session.id, {
    id: crypto.randomUUID(),
    kind: "flag",
    atMs: 14_000,
    authorId: people.interviewerId,
  });
  await addNote(scope, session.id, {
    id: crypto.randomUUID(),
    kind: "note",
    atMs: 30_000,
    text: "Ask about the load test numbers in the next round.",
    authorId: people.interviewerId,
  });

  const [app] = await scope.tx
    .select({ roleId: schema.applications.jobRoleId })
    .from(schema.applications)
    .where(eq(schema.applications.id, interview.applicationId));
  const reqs = app ? await listRequirements(scope, app.roleId) : [];
  await transitionSession(scope, session.id, "syncing", { reason: "ended" });
  await storeSessionRecord(scope, session.id, {
    durationMs: 18 * 60_000,
    endedAt: new Date(scheduledAt.getTime() + 20 * 60_000),
    screenShareWarningAcknowledged: null,
    questionsAsked: 3,
    finalCoverage: reqs.slice(0, 2).map((r) => ({
      targetType: "requirement" as const,
      targetId: r.id,
      level: "covered" as const,
      source: "ai" as const,
    })),
    audioQuality: { warnings: 0, codes: [] },
    record: { seeded: true },
    appVersion: "0.1.0",
  });
  await transitionSession(scope, session.id, "completed");
  return 1;
}
