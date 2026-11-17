import {
  getCaptureSettings,
  listExpiredRecordings,
  listWorkspaceIds,
  markMediaDeleted,
  purgeTranscriptText,
  recordAudit,
  withWorkspace,
  type Database,
} from "@ii/database";
import type { Storage } from "@ii/storage";
import type { Logger } from "pino";

/**
 * Spec 06 retention jobs (Req 28.1, 28.2), daily. Each workspace's own retention settings apply,
 * to new and existing data alike (Req 28.3). Idempotent: a second run finds nothing to do.
 * Logs and audit rows hold counts and channels only.
 */

/** `recording.retention`: delete recordings past the recording retention. */
export async function processRecordingRetention(deps: {
  db: Database;
  storage: Storage;
  logger: Logger;
}): Promise<{ deleted: number; failed: number }> {
  let deleted = 0;
  let failed = 0;
  for (const workspaceId of await listWorkspaceIds(deps.db)) {
    const ctx = { workspaceId, userId: null };
    const due = await withWorkspace(deps.db, ctx, async (s) =>
      listExpiredRecordings(s, (await getCaptureSettings(s)).recordingRetentionDays),
    );
    for (const a of due) {
      try {
        await deps.storage.deleteObject({ workspaceId }, { key: a.storageKey });
      } catch {
        failed++; // retried tomorrow; the row stays undeleted until storage answers
        continue;
      }
      await withWorkspace(deps.db, ctx, async (s) => {
        if (!(await markMediaDeleted(s, a.id))) return;
        await recordAudit(s, {
          action: "recording.deleted",
          resourceType: "session",
          resourceId: a.sessionId,
          metadata: { channel: a.channel, reason: "retention" },
        });
        deleted++;
      });
    }
  }
  deps.logger.info({ job: "recording.retention", deleted, failed }, "recording retention done");
  return { deleted, failed };
}

/** `transcript.retention`: blank transcript, claim and note text past the transcript retention. */
export async function processTranscriptRetention(deps: {
  db: Database;
  logger: Logger;
}): Promise<{ sessions: number; segments: number; claims: number; notes: number }> {
  const total = { sessions: 0, segments: 0, claims: 0, notes: 0 };
  for (const workspaceId of await listWorkspaceIds(deps.db)) {
    await withWorkspace(deps.db, { workspaceId, userId: null }, async (s) => {
      const days = (await getCaptureSettings(s)).transcriptRetentionDays;
      const r = await purgeTranscriptText(s, days);
      if (!r.sessions) return;
      await recordAudit(s, {
        action: "transcript.purged",
        resourceType: "workspace",
        resourceId: workspaceId,
        metadata: r,
      });
      total.sessions += r.sessions;
      total.segments += r.segments;
      total.claims += r.claims;
      total.notes += r.notes;
    });
  }
  deps.logger.info({ job: "transcript.retention", ...total }, "transcript retention done");
  return total;
}
