import "server-only";
import {
  getInterview,
  getSession,
  listMediaAssets,
  listSegments,
  listSessionEvents,
  listSessionNotes,
  listSpeakers,
  recordAudit,
  type InterviewSession,
  type Scope,
} from "@ii/database";
import { errors, type Role } from "@ii/shared";
import type { MediaChannel } from "@ii/validation";
import { getStorage } from "../storage";
import { interviewViewer } from "./interview-access";

/**
 * Playback after the interview (spec 06 Req 27): the transcript with flags, notes and paused
 * gaps, and a 5-minute signed GET per channel. `recordings.play` (owners, recruiters,
 * interviewers) plus the interview's own visibility: an interviewer only for interviews they're
 * assigned to; hiring managers never. No storage key or permanent URL leaves this module.
 */

export type TranscriptView = {
  sessionId: string;
  recordingEnabled: boolean;
  segments: {
    id: string;
    who: "interviewer" | "candidate" | "other";
    startMs: number;
    endMs: number;
    /** Null once the transcript retention has passed (Req 28.2). */
    text: string | null;
  }[];
  notes: { id: string; kind: "note" | "flag"; atMs: number; text: string | null }[];
  pauses: { fromMs: number; toMs: number }[];
  channels: {
    channel: MediaChannel;
    state: "ready" | "uploading" | "failed" | "deleted";
    durationMs: number | null;
  }[];
};

async function requireVisibleSession(
  scope: Scope,
  role: Role,
  sessionId: string,
): Promise<InterviewSession> {
  const s = await getSession(scope, sessionId);
  if (!s || s.kind !== "interview" || !s.interviewId) throw errors.notFound("Session");
  const visible = await getInterview(scope, s.interviewId, await interviewViewer(scope, role));
  if (!visible) throw errors.notFound("Session");
  return s;
}

function roleOf(
  seg: { channel: string; speaker: string },
  map: ReadonlyMap<string, string>,
): TranscriptView["segments"][number]["who"] {
  const assigned = map.get(seg.speaker);
  if (assigned === "interviewer" || assigned === "candidate" || assigned === "other")
    return assigned;
  if (seg.speaker === "candidate") return "candidate";
  if (seg.channel === "system" || seg.channel === "synthetic") return "candidate";
  if (seg.speaker === "mic" || seg.speaker === "interviewer") return "interviewer";
  return "other";
}

/** Pause → resume pairs from the session's events (an unmatched pause runs to the end). */
export function pausesFrom(
  events: { type: string; atMs: number }[],
  endMs: number,
): { fromMs: number; toMs: number }[] {
  const out: { fromMs: number; toMs: number }[] = [];
  let open: number | null = null;
  for (const e of [...events].sort((a, b) => a.atMs - b.atMs)) {
    if (e.type === "paused" && open === null) open = e.atMs;
    if (e.type === "resumed" && open !== null) {
      out.push({ fromMs: open, toMs: e.atMs });
      open = null;
    }
  }
  if (open !== null) out.push({ fromMs: open, toMs: Math.max(open, endMs) });
  return out;
}

export async function getTranscript(
  scope: Scope,
  role: Role,
  sessionId: string,
): Promise<TranscriptView> {
  const s = await requireVisibleSession(scope, role, sessionId);
  const [segments, speakers, notes, events, assets] = [
    await listSegments(scope, s.id),
    await listSpeakers(scope, s.id),
    await listSessionNotes(scope, s.id),
    await listSessionEvents(scope, s.id),
    await listMediaAssets(scope, s.id),
  ];
  const map = new Map(speakers.map((x) => [x.speaker, x.role as string]));
  return {
    sessionId: s.id,
    recordingEnabled: s.recordingEnabled,
    segments: segments.map((g) => ({
      id: g.id,
      who: roleOf(g, map),
      startMs: g.startMs,
      endMs: g.endMs,
      text: g.purgedAt ? null : g.text,
    })),
    notes: notes.map((n) => ({
      id: n.id,
      kind: n.kind,
      atMs: n.atMs,
      text: n.purgedAt ? null : n.text,
    })),
    pauses: pausesFrom(events, s.durationMs ?? 0),
    channels: assets.map((a) => ({
      channel: a.channel,
      state: a.deletedAt
        ? "deleted"
        : a.uploadStatus === "complete"
          ? "ready"
          : a.uploadStatus === "failed"
            ? "failed"
            : "uploading",
      durationMs: a.durationMs,
    })),
  };
}

/** A 5-minute signed GET for one channel's recording; audited as `recording.accessed`. */
export async function getPlaybackUrl(
  scope: Scope,
  role: Role,
  sessionId: string,
  channel: MediaChannel,
): Promise<{ url: string; expiresAt: string }> {
  const s = await requireVisibleSession(scope, role, sessionId);
  const asset = (await listMediaAssets(scope, s.id)).find((a) => a.channel === channel);
  if (!asset || asset.deletedAt || asset.uploadStatus !== "complete")
    throw errors.notFound("Recording");
  const signed = await getStorage().signDownload(
    { workspaceId: scope.ctx.workspaceId },
    { key: asset.storageKey, ttlSeconds: 300 },
  );
  await recordAudit(scope, {
    action: "recording.accessed",
    resourceType: "session",
    resourceId: s.id,
    metadata: { channel },
  });
  return { url: signed.url, expiresAt: signed.expiresAt.toISOString() };
}
