import { and, eq, inArray, isNotNull, isNull, lt, sql } from "drizzle-orm";
import type { Scope } from "../context";
import {
  interviews,
  interviewSessions,
  mediaAssets,
  sessionClaims,
  sessionNotes,
  transcriptSegments,
} from "../schema";

/**
 * Spec 06 retention (Req 28). Ages count from when the session ended. Everything runs inside
 * withWorkspace(), so RLS scopes every row; both purges are idempotent.
 */

const ws = (s: Scope) => s.ctx.workspaceId;
const olderThan = (days: number) => sql`now() - make_interval(days => ${days})`;

/** Complete recordings of sessions that ended more than `days` ago and aren't deleted yet. */
export async function listExpiredRecordings(
  scope: Scope,
  days: number,
  limit = 500,
): Promise<{ id: string; sessionId: string; channel: string; storageKey: string }[]> {
  return scope.tx
    .select({
      id: mediaAssets.id,
      sessionId: mediaAssets.sessionId,
      channel: mediaAssets.channel,
      storageKey: mediaAssets.storageKey,
    })
    .from(mediaAssets)
    .innerJoin(
      interviewSessions,
      and(
        eq(interviewSessions.workspaceId, mediaAssets.workspaceId),
        eq(interviewSessions.id, mediaAssets.sessionId),
      ),
    )
    .where(
      and(
        eq(mediaAssets.workspaceId, ws(scope)),
        isNull(mediaAssets.deletedAt),
        isNotNull(interviewSessions.endedAt),
        lt(interviewSessions.endedAt, olderThan(days)),
      ),
    )
    .limit(limit);
}

export async function markMediaDeleted(scope: Scope, assetId: string): Promise<boolean> {
  const rows = await scope.tx
    .update(mediaAssets)
    .set({ deletedAt: new Date() })
    .where(
      and(
        eq(mediaAssets.workspaceId, ws(scope)),
        eq(mediaAssets.id, assetId),
        isNull(mediaAssets.deletedAt),
      ),
    )
    .returning({ id: mediaAssets.id });
  return rows.length > 0;
}

/**
 * Blanks the text of transcript segments, claims and notes (and the rolling summary) for
 * interview sessions that ended more than `days` ago; rows stay so coverage, suggestions and
 * claims keep valid references (Req 28.2). Returns counts only.
 */
export async function purgeTranscriptText(
  scope: Scope,
  days: number,
): Promise<{ sessions: number; segments: number; claims: number; notes: number }> {
  const due = await scope.tx
    .select({ id: interviewSessions.id })
    .from(interviewSessions)
    .where(
      and(
        eq(interviewSessions.workspaceId, ws(scope)),
        eq(interviewSessions.kind, "interview"),
        isNull(interviewSessions.textPurgedAt),
        isNotNull(interviewSessions.endedAt),
        lt(interviewSessions.endedAt, olderThan(days)),
      ),
    )
    .limit(500);
  const ids = due.map((r) => r.id);
  if (!ids.length) return { sessions: 0, segments: 0, claims: 0, notes: 0 };
  const now = new Date();
  const segments = await scope.tx
    .update(transcriptSegments)
    .set({ text: null, originalText: null, purgedAt: now })
    .where(
      and(
        eq(transcriptSegments.workspaceId, ws(scope)),
        inArray(transcriptSegments.sessionId, ids),
        isNull(transcriptSegments.purgedAt),
      ),
    )
    .returning({ id: transcriptSegments.id });
  const claims = await scope.tx
    .update(sessionClaims)
    .set({ subject: null, value: null, quote: null, purgedAt: now })
    .where(
      and(
        eq(sessionClaims.workspaceId, ws(scope)),
        inArray(sessionClaims.sessionId, ids),
        isNull(sessionClaims.purgedAt),
      ),
    )
    .returning({ id: sessionClaims.id });
  const notes = await scope.tx
    .update(sessionNotes)
    .set({ text: null, purgedAt: now })
    .where(
      and(
        eq(sessionNotes.workspaceId, ws(scope)),
        inArray(sessionNotes.sessionId, ids),
        isNull(sessionNotes.purgedAt),
      ),
    )
    .returning({ id: sessionNotes.id });
  await scope.tx
    .update(interviewSessions)
    .set({ textPurgedAt: now, rollingSummary: null })
    .where(and(eq(interviewSessions.workspaceId, ws(scope)), inArray(interviewSessions.id, ids)));
  return {
    sessions: ids.length,
    segments: segments.length,
    claims: claims.length,
    notes: notes.length,
  };
}

/** Interview sessions of these applications (candidate deletion removes their live runs). */
export async function listSessionIdsForApplications(
  scope: Scope,
  applicationIds: string[],
): Promise<string[]> {
  if (!applicationIds.length) return [];
  const rows = await scope.tx
    .select({ id: interviewSessions.id })
    .from(interviewSessions)
    .innerJoin(
      interviews,
      and(
        eq(interviews.workspaceId, interviewSessions.workspaceId),
        eq(interviews.id, interviewSessions.interviewId),
      ),
    )
    .where(
      and(
        eq(interviewSessions.workspaceId, ws(scope)),
        inArray(interviews.applicationId, applicationIds),
      ),
    );
  return rows.map((r) => r.id);
}
