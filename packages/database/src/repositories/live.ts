import { and, asc, eq, gt, inArray, isNull, lt, sql } from "drizzle-orm";
import type {
  ClaimKind,
  CoverageTargetType,
  LiveKeyPoint,
  LiveSourceRef,
  SuggestionOrigin,
  SuggestionStatus,
  SuggestionType,
} from "@ii/validation";
import type { Scope } from "../context";
import {
  coverageEvents,
  coverageOverrides,
  sessionClaims,
  sessionClashes,
  sessionNotes,
  suggestedQuestions,
  termExplanations,
  transcriptSegments,
  type CoverageEvent,
  type CoverageOverride,
  type SessionClaim,
  type SessionNote,
  type SuggestedQuestion,
  type TranscriptSegment,
} from "../schema";

/**
 * The live copilot's tables (spec 06 design "Data model"): transcript, coverage, suggestions,
 * claims, clashes, notes and the term cache. Every function takes a `Scope` and filters on its
 * workspace as well as RLS.
 */

const ws = (scope: Scope) => scope.ctx.workspaceId;

/* ------------------------------------------------------------------------------ transcript */

export type NewSegment = {
  seq: number;
  channel: "mic" | "system" | "synthetic";
  startMs: number;
  endMs: number;
  speaker: string;
  text: string;
  confidence?: number | null;
};

/** Store a final segment; a repeated `(session, seq)` returns the stored one (idempotent). */
export async function insertSegment(
  scope: Scope,
  sessionId: string,
  s: NewSegment,
): Promise<{ segment: TranscriptSegment; created: boolean }> {
  const [row] = await scope.tx
    .insert(transcriptSegments)
    .values({
      workspaceId: ws(scope),
      sessionId,
      seq: s.seq,
      channel: s.channel,
      startMs: s.startMs,
      endMs: Math.max(s.endMs, s.startMs),
      speaker: s.speaker,
      text: s.text,
      confidence: s.confidence ?? null,
    })
    .onConflictDoNothing({ target: [transcriptSegments.sessionId, transcriptSegments.seq] })
    .returning();
  if (row) return { segment: row, created: true };
  const [existing] = await scope.tx
    .select()
    .from(transcriptSegments)
    .where(
      and(
        eq(transcriptSegments.workspaceId, ws(scope)),
        eq(transcriptSegments.sessionId, sessionId),
        eq(transcriptSegments.seq, s.seq),
      ),
    );
  return { segment: existing!, created: false };
}

/** The next free sequence number (server-made segments: the practice candidate's answers). */
export async function nextSegmentSeq(scope: Scope, sessionId: string): Promise<number> {
  const [row] = await scope.tx
    .select({ max: sql<number | null>`max(${transcriptSegments.seq})` })
    .from(transcriptSegments)
    .where(
      and(
        eq(transcriptSegments.workspaceId, ws(scope)),
        eq(transcriptSegments.sessionId, sessionId),
        eq(transcriptSegments.source, "live"),
      ),
    );
  return (row?.max ?? -1) + 1;
}

/**
 * A session's transcript. ADR-032: once the final transcript from the recording exists, it is
 * the transcript ("best", the default); "live" asks for what was transcribed during the
 * interview. Looking up by `ids` returns those rows whatever their source.
 */
export async function listSegments(
  scope: Scope,
  sessionId: string,
  opts: { ids?: string[]; source?: "best" | "live" | "recording" } = {},
): Promise<TranscriptSegment[]> {
  if (opts.ids && opts.ids.length === 0) return [];
  const rows = await scope.tx
    .select()
    .from(transcriptSegments)
    .where(
      and(
        eq(transcriptSegments.workspaceId, ws(scope)),
        eq(transcriptSegments.sessionId, sessionId),
        opts.ids ? inArray(transcriptSegments.id, opts.ids) : undefined,
      ),
    )
    .orderBy(asc(transcriptSegments.startMs), asc(transcriptSegments.seq));
  if (opts.ids) return rows;
  const source = opts.source ?? "best";
  if (source !== "best") return rows.filter((r) => r.source === source);
  const final = rows.filter((r) => r.source === "recording");
  return final.length ? final : rows;
}

/** First sequence number of the final transcript's rows (live rows count up from 0). */
export const RECORDING_SEQ_BASE = 1_000_000;

/**
 * ADR-032: store the final transcript made from the recording, replacing an earlier one (a rerun).
 * The live rows stay: suggestions and notes made during the interview still point at them.
 */
export async function replaceRecordingSegments(
  scope: Scope,
  sessionId: string,
  segments: Omit<NewSegment, "seq">[],
): Promise<number> {
  await scope.tx
    .delete(transcriptSegments)
    .where(
      and(
        eq(transcriptSegments.workspaceId, ws(scope)),
        eq(transcriptSegments.sessionId, sessionId),
        eq(transcriptSegments.source, "recording"),
      ),
    );
  if (!segments.length) return 0;
  const rows = segments.map((s, i) => ({
    workspaceId: ws(scope),
    sessionId,
    seq: RECORDING_SEQ_BASE + i,
    channel: s.channel,
    startMs: s.startMs,
    endMs: Math.max(s.endMs, s.startMs),
    speaker: s.speaker,
    text: s.text,
    confidence: s.confidence ?? null,
    source: "recording",
  }));
  for (let i = 0; i < rows.length; i += 500)
    await scope.tx.insert(transcriptSegments).values(rows.slice(i, i + 500));
  return rows.length;
}

/** A person's correction (Req 14): the first edit keeps the original text. */
/**
 * Sets who said one segment: the interviewer's correction, or a label once in-person labelling
 * exists (D29). The text is untouched.
 */
export async function setSegmentSpeaker(
  scope: Scope,
  sessionId: string,
  segmentId: string,
  speaker: string,
  userId: string,
): Promise<TranscriptSegment | null> {
  const [row] = await scope.tx
    .update(transcriptSegments)
    .set({ speaker, editedBy: userId, editedAt: new Date() })
    .where(
      and(
        eq(transcriptSegments.workspaceId, ws(scope)),
        eq(transcriptSegments.sessionId, sessionId),
        eq(transcriptSegments.id, segmentId),
      ),
    )
    .returning();
  return row ?? null;
}

/** ADR-031: a speaker label the AI set (in person, one microphone); not a person's edit. */
export async function labelSegmentSpeaker(
  scope: Scope,
  sessionId: string,
  segmentId: string,
  speaker: "interviewer" | "candidate",
): Promise<TranscriptSegment | null> {
  const [row] = await scope.tx
    .update(transcriptSegments)
    .set({ speaker })
    .where(
      and(
        eq(transcriptSegments.workspaceId, ws(scope)),
        eq(transcriptSegments.sessionId, sessionId),
        eq(transcriptSegments.id, segmentId),
        eq(transcriptSegments.speaker, "pending"),
      ),
    )
    .returning();
  return row ?? null;
}

export async function editSegmentText(
  scope: Scope,
  sessionId: string,
  segmentId: string,
  text: string,
  userId: string,
): Promise<TranscriptSegment | null> {
  const [row] = await scope.tx
    .update(transcriptSegments)
    .set({
      text,
      originalText: sql`coalesce(${transcriptSegments.originalText}, ${transcriptSegments.text})`,
      editedBy: userId,
      editedAt: new Date(),
    })
    .where(
      and(
        eq(transcriptSegments.workspaceId, ws(scope)),
        eq(transcriptSegments.sessionId, sessionId),
        eq(transcriptSegments.id, segmentId),
        isNull(transcriptSegments.purgedAt),
      ),
    )
    .returning();
  return row ?? null;
}

/* -------------------------------------------------------------------------------- coverage */

export async function insertCoverageEvents(
  scope: Scope,
  sessionId: string,
  turnSeq: number,
  events: {
    targetType: CoverageTargetType;
    targetId: string;
    level: "touched" | "covered";
    segmentIds: string[];
  }[],
): Promise<void> {
  if (events.length === 0) return;
  await scope.tx
    .insert(coverageEvents)
    .values(events.map((e) => ({ ...e, workspaceId: ws(scope), sessionId, turnSeq })));
}

export async function listCoverageEvents(
  scope: Scope,
  sessionId: string,
): Promise<CoverageEvent[]> {
  return scope.tx
    .select()
    .from(coverageEvents)
    .where(and(eq(coverageEvents.workspaceId, ws(scope)), eq(coverageEvents.sessionId, sessionId)))
    .orderBy(asc(coverageEvents.createdAt));
}

/** Manual override (Req 16.4); `auto` removes it so the AI value shows again. */
export async function setCoverageOverride(
  scope: Scope,
  sessionId: string,
  targetType: CoverageTargetType,
  targetId: string,
  state: "covered" | "not_covered" | "auto",
  userId: string,
): Promise<void> {
  const key = and(
    eq(coverageOverrides.workspaceId, ws(scope)),
    eq(coverageOverrides.sessionId, sessionId),
    eq(coverageOverrides.targetType, targetType),
    eq(coverageOverrides.targetId, targetId),
  );
  if (state === "auto") {
    await scope.tx.delete(coverageOverrides).where(key);
    return;
  }
  await scope.tx
    .insert(coverageOverrides)
    .values({ workspaceId: ws(scope), sessionId, targetType, targetId, state, setBy: userId })
    .onConflictDoUpdate({
      target: [
        coverageOverrides.sessionId,
        coverageOverrides.targetType,
        coverageOverrides.targetId,
      ],
      set: { state, setBy: userId, setAt: new Date() },
    });
}

export async function listCoverageOverrides(
  scope: Scope,
  sessionId: string,
): Promise<CoverageOverride[]> {
  return scope.tx
    .select()
    .from(coverageOverrides)
    .where(
      and(eq(coverageOverrides.workspaceId, ws(scope)), eq(coverageOverrides.sessionId, sessionId)),
    );
}

/* ----------------------------------------------------------------------------- suggestions */

export type NewSuggestion = {
  turnSeq: number;
  type: SuggestionType;
  question: string;
  why: string;
  keyPoints: LiveKeyPoint[];
  targets: string[];
  sources: LiveSourceRef[];
  priority: 1 | 2 | 3;
  origin: SuggestionOrigin;
  planItemId?: string | null;
};

export async function insertSuggestions(
  scope: Scope,
  sessionId: string,
  items: NewSuggestion[],
): Promise<SuggestedQuestion[]> {
  if (items.length === 0) return [];
  // One millisecond apart, so a list keeps its order when it's read back (listSuggestions sorts
  // by shownAt; rows inserted together would otherwise tie and fall back to their random IDs).
  const now = Date.now();
  return scope.tx
    .insert(suggestedQuestions)
    .values(
      items.map((i, k) => ({
        shownAt: new Date(now + k),
        ...i,
        planItemId: i.planItemId ?? null,
        workspaceId: ws(scope),
        sessionId,
      })),
    )
    .returning();
}

export async function listSuggestions(
  scope: Scope,
  sessionId: string,
  opts: { turnSeq?: number } = {},
): Promise<SuggestedQuestion[]> {
  return scope.tx
    .select()
    .from(suggestedQuestions)
    .where(
      and(
        eq(suggestedQuestions.workspaceId, ws(scope)),
        eq(suggestedQuestions.sessionId, sessionId),
        opts.turnSeq !== undefined ? eq(suggestedQuestions.turnSeq, opts.turnSeq) : undefined,
      ),
    )
    .orderBy(
      asc(suggestedQuestions.turnSeq),
      asc(suggestedQuestions.shownAt),
      asc(suggestedQuestions.id),
    );
}

/**
 * An interviewer action (Req 23), idempotent by `actionId`: the same action again returns the
 * stored row with `repeated: true`. The trigger refuses moves not allowed (KV006).
 */
export async function actOnSuggestion(
  scope: Scope,
  sessionId: string,
  suggestionId: string,
  action: Exclude<SuggestionStatus, "shown">,
  actionId: string,
  userId: string,
): Promise<{ row: SuggestedQuestion; repeated: boolean } | null> {
  const [byAction] = await scope.tx
    .select()
    .from(suggestedQuestions)
    .where(
      and(eq(suggestedQuestions.workspaceId, ws(scope)), eq(suggestedQuestions.actionId, actionId)),
    );
  if (byAction) {
    return byAction.sessionId === sessionId && byAction.id === suggestionId
      ? { row: byAction, repeated: true }
      : null;
  }
  const [row] = await scope.tx
    .update(suggestedQuestions)
    .set({ status: action, actedAt: new Date(), actedBy: userId, actionId })
    .where(
      and(
        eq(suggestedQuestions.workspaceId, ws(scope)),
        eq(suggestedQuestions.sessionId, sessionId),
        eq(suggestedQuestions.id, suggestionId),
      ),
    )
    .returning();
  return row ? { row, repeated: false } : null;
}

/* ---------------------------------------------------------------------------------- claims */

export async function insertClaims(
  scope: Scope,
  sessionId: string,
  turnSeq: number,
  claims: {
    kind: ClaimKind;
    subject: string;
    value: string;
    quote: string;
    segmentIds: string[];
    atMs: number;
  }[],
): Promise<SessionClaim[]> {
  if (claims.length === 0) return [];
  return scope.tx
    .insert(sessionClaims)
    .values(claims.map((c) => ({ ...c, workspaceId: ws(scope), sessionId, turnSeq })))
    .returning();
}

export async function listClaims(scope: Scope, sessionId: string): Promise<SessionClaim[]> {
  return scope.tx
    .select()
    .from(sessionClaims)
    .where(and(eq(sessionClaims.workspaceId, ws(scope)), eq(sessionClaims.sessionId, sessionId)))
    .orderBy(asc(sessionClaims.atMs));
}

/** The session's live clashes (spec 06 Req 21), for the report's points to clarify (FR-612). */
export async function listClashes(
  scope: Scope,
  sessionId: string,
): Promise<(typeof sessionClashes.$inferSelect)[]> {
  return scope.tx
    .select()
    .from(sessionClashes)
    .where(and(eq(sessionClashes.workspaceId, ws(scope)), eq(sessionClashes.sessionId, sessionId)));
}

export async function insertClash(
  scope: Scope,
  sessionId: string,
  c: {
    claimId: string;
    otherClaimId?: string | null;
    profileFactId?: string | null;
    suggestionId?: string | null;
  },
): Promise<void> {
  await scope.tx.insert(sessionClashes).values({
    workspaceId: ws(scope),
    sessionId,
    claimId: c.claimId,
    otherClaimId: c.otherClaimId ?? null,
    profileFactId: c.profileFactId ?? null,
    suggestionId: c.suggestionId ?? null,
  });
}

/* ----------------------------------------------------------------------------------- notes */

/** Idempotent by the client's note ID (Req 23.5). Returns false for a repeat. */
export async function addNote(
  scope: Scope,
  sessionId: string,
  n: { id: string; kind: "note" | "flag"; atMs: number; text?: string | null; authorId: string },
): Promise<boolean> {
  const rows = await scope.tx
    .insert(sessionNotes)
    .values({ ...n, text: n.text ?? null, workspaceId: ws(scope), sessionId })
    .onConflictDoNothing({ target: sessionNotes.id })
    .returning({ id: sessionNotes.id });
  return rows.length > 0;
}

export async function listSessionNotes(scope: Scope, sessionId: string): Promise<SessionNote[]> {
  return scope.tx
    .select()
    .from(sessionNotes)
    .where(and(eq(sessionNotes.workspaceId, ws(scope)), eq(sessionNotes.sessionId, sessionId)))
    .orderBy(asc(sessionNotes.atMs));
}

/* ------------------------------------------------------------------------------ term cache */

export async function getTermExplanation(
  scope: Scope,
  roleId: string,
  termNorm: string,
): Promise<string | null> {
  const [row] = await scope.tx
    .select({ text: termExplanations.text })
    .from(termExplanations)
    .where(
      and(
        eq(termExplanations.workspaceId, ws(scope)),
        eq(termExplanations.roleId, roleId),
        eq(termExplanations.termNorm, termNorm),
        gt(termExplanations.expiresAt, sql`now()`),
      ),
    );
  return row?.text ?? null;
}

export async function putTermExplanation(
  scope: Scope,
  roleId: string,
  termNorm: string,
  text: string,
  agentVersion: number,
  days = 30,
): Promise<void> {
  const expiresAt = new Date(Date.now() + days * 86_400_000);
  await scope.tx
    .insert(termExplanations)
    .values({ workspaceId: ws(scope), roleId, termNorm, text, agentVersion, expiresAt })
    .onConflictDoUpdate({
      target: [termExplanations.workspaceId, termExplanations.roleId, termExplanations.termNorm],
      set: { text, agentVersion, expiresAt },
    });
}

export async function purgeExpiredTerms(scope: Scope): Promise<number> {
  const rows = await scope.tx
    .delete(termExplanations)
    .where(
      and(eq(termExplanations.workspaceId, ws(scope)), lt(termExplanations.expiresAt, sql`now()`)),
    )
    .returning({ termNorm: termExplanations.termNorm });
  return rows.length;
}
