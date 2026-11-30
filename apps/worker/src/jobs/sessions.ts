import { createHash } from "node:crypto";
import {
  getMediaAsset,
  getSession,
  listChunks,
  listMediaAssets,
  listSessionsAwaitingAssessment,
  listStaleSessions,
  listOrphanedLiveRuns,
  finishWorkflowRun,
  addSessionCost,
  runLedgerCost,
  deleteWorkflowRun,
  listWorkspaceIds,
  markChunkVerified,
  recordAudit,
  transitionSession,
  updateMediaAsset,
  withWorkspace,
  type Database,
} from "@ii/database";
import { PRACTICE_LIMIT_SECONDS } from "@ii/shared";
import type { Storage } from "@ii/storage";
import { MediaJobPayload, SessionJobPayload } from "@ii/validation";
import type { Job } from "pg-boss";
import type { Logger } from "pino";

/**
 * Spec 06 session jobs (Req 11, 25; design.md "Status machine"). IDs only in payloads; every
 * read and write goes through withWorkspace(). Logs and audit rows hold codes and counts.
 */

type Deps = {
  db: Database;
  storage: Storage;
  logger: Logger;
  enqueueFinalize?: (workspaceId: string, sessionId: string) => Promise<void>;
  /** Spec 03 D15: set when AI is on; starts the analysis of a completed session. */
  enqueueAssessment?: (workspaceId: string, sessionId: string) => Promise<void>;
};

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
export const MAX_FINALIZE_ATTEMPTS = 5;

/**
 * `media.finalize`: read every chunk back, check its size and SHA-256, compose the full recording,
 * check the manifest, delete the chunk objects. A bad or missing chunk is left unverified (the
 * app re-uploads it); after 5 attempts the channel is `failed`.
 */
export async function processMediaFinalize(deps: Deps, job: Pick<Job<unknown>, "id" | "data">) {
  const parsed = MediaJobPayload.safeParse(job.data);
  if (!parsed.success) return { outcome: "invalid_payload" as const };
  const { workspaceId, mediaAssetId } = parsed.data;
  const ctx = { workspaceId, userId: null };
  const loaded = await withWorkspace(deps.db, ctx, async (s) => {
    const asset = await getMediaAsset(s, mediaAssetId);
    return asset ? { asset, chunks: await listChunks(s, asset.id) } : null;
  });
  if (!loaded || loaded.asset.uploadStatus === "complete") return { outcome: "skipped" as const };
  const { asset, chunks } = loaded;
  const prefix = asset.storageKey.replace(/\/full$/, "");
  const count = asset.chunkCount ?? chunks.length;
  const parts: Uint8Array[] = [];
  const missing: number[] = [];
  for (let idx = 0; idx < count; idx++) {
    const c = chunks.find((x) => x.idx === idx);
    if (!c) {
      missing.push(idx);
      continue;
    }
    const bytes = await deps.storage
      .getObject({ workspaceId }, { key: `${prefix}/c${idx}` })
      .catch(() => null);
    if (!bytes || bytes.byteLength !== c.sizeBytes || sha256(bytes) !== c.sha256) {
      missing.push(idx);
      continue;
    }
    parts.push(bytes);
    if (!c.verifiedAt)
      await withWorkspace(deps.db, ctx, (s) => markChunkVerified(s, asset.id, idx));
  }
  const manifest = createHash("sha256")
    .update(
      chunks
        .slice(0, count)
        .map((c) => c.sha256)
        .join("\n"),
    )
    .digest("hex");
  if (missing.length || (asset.manifestSha256 && manifest !== asset.manifestSha256)) {
    const failed = asset.finalizeAttempts + 1 >= MAX_FINALIZE_ATTEMPTS;
    await withWorkspace(deps.db, ctx, async (s) => {
      await updateMediaAsset(s, asset.id, {
        bumpAttempts: true,
        ...(failed
          ? {
              uploadStatus: "failed",
              failureCode: missing.length ? "UPLOAD_FAILED" : "CHECKSUM_MISMATCH",
            }
          : {}),
      });
      if (failed)
        await recordAudit(s, {
          action: "recording.upload_failed",
          resourceType: "session",
          resourceId: asset.sessionId,
          metadata: { channel: asset.channel, missing: missing.length },
        });
    });
    deps.logger.info(
      { job: "media.finalize", mediaAssetId, missing: missing.length, failed },
      "recording incomplete",
    );
    if (failed) await deps.enqueueFinalize?.(workspaceId, asset.sessionId);
    return { outcome: failed ? ("failed" as const) : ("incomplete" as const), missing };
  }
  const total = parts.reduce((n, p) => n + p.byteLength, 0);
  const full = new Uint8Array(total);
  let o = 0;
  for (const p of parts) {
    full.set(p, o);
    o += p.byteLength;
  }
  await deps.storage.putObject(
    { workspaceId },
    { key: asset.storageKey, body: full, contentType: asset.mime },
  );
  // Recorded as complete before the chunks go: a crash in between can leave stray chunk
  // objects, never a recording that can't be finished (the next attempt would find no chunks).
  await withWorkspace(deps.db, ctx, async (s) => {
    await updateMediaAsset(s, asset.id, {
      uploadStatus: "complete",
      sizeBytes: total,
      failureCode: null,
    });
    await recordAudit(s, {
      action: "recording.uploaded",
      resourceType: "session",
      resourceId: asset.sessionId,
      metadata: { channel: asset.channel, chunks: count },
    });
  });
  for (let idx = 0; idx < count; idx++)
    await deps.storage.deleteObject({ workspaceId }, { key: `${prefix}/c${idx}` }).catch(() => {});
  await deps.enqueueFinalize?.(workspaceId, asset.sessionId);
  return { outcome: "complete" as const };
}

/** The channels a capture mode records (as the desktop's capture controller does). */
export function expectedChannels(mode: string): ("mic" | "system")[] {
  return mode === "video_call" ? ["system", "mic"] : ["mic"];
}

/**
 * `session.finalize`: a `syncing` session becomes `completed` once its record is stored and every
 * recorded channel is complete (or recording is off), `failed` when a channel failed. Otherwise it
 * waits for the next upload.
 */
export async function processSessionFinalize(deps: Deps, job: Pick<Job<unknown>, "id" | "data">) {
  const parsed = SessionJobPayload.safeParse(job.data);
  if (!parsed.success) return { outcome: "invalid_payload" as const };
  const { workspaceId, sessionId } = parsed.data;
  return withWorkspace(deps.db, { workspaceId, userId: null }, async (s) => {
    const session = await getSession(s, sessionId);
    if (!session || session.status !== "syncing") return { outcome: "skipped" as const };
    if (!session.recordSyncedAt) return { outcome: "waiting" as const };
    const assets = await listMediaAssets(s, sessionId);
    if (session.recordingEnabled) {
      if (assets.some((a) => a.uploadStatus === "failed")) {
        await transitionSession(s, sessionId, "failed", { code: "UPLOAD_FAILED" });
        return { outcome: "failed" as const };
      }
      // Every channel the capture mode records must be complete, not only the ones that have
      // started uploading: the desktop uploads its channels one after another (video call:
      // system, then mic), so finishing the first must not complete the session and lock the
      // second out (CHUNK uploads to a completed session are refused).
      const expected = expectedChannels(session.captureMode);
      const done = new Set(
        assets.filter((a) => a.uploadStatus === "complete").map((a) => a.channel),
      );
      if (assets.some((a) => a.uploadStatus !== "complete") || expected.some((c) => !done.has(c)))
        return { outcome: "waiting" as const };
    }
    await transitionSession(s, sessionId, "completed");
    await recordAudit(s, {
      action: "session.completed",
      resourceType: "session",
      resourceId: sessionId,
    });
    return { outcome: "completed" as const };
  }).then(async (r) => {
    if (r.outcome === "completed") await deps.enqueueAssessment?.(workspaceId, sessionId);
    return r;
  });
}

/**
 * `session.sweep` (every 5 minutes): sessions with no client contact for 10 minutes move to
 * `syncing` (abandoned); sessions still syncing after 7 days fail (UPLOAD_ABANDONED); practice
 * sessions still running 5 minutes past their 15-minute limit end (`time_limit`), so a closed
 * browser doesn't leave one "In progress".
 */
export async function processSessionSweep(deps: Pick<Deps, "db" | "logger" | "enqueueAssessment">) {
  let abandoned = 0;
  let expired = 0;
  let practiceEnded = 0;
  let analyses = 0;
  let orphanedRuns = 0;
  for (const workspaceId of await listWorkspaceIds(deps.db)) {
    await withWorkspace(deps.db, { workspaceId, userId: null }, async (s) => {
      const stale = await listStaleSessions(s, {
        idleMinutes: 10,
        maxSyncDays: 7,
        practiceMaxMinutes: PRACTICE_LIMIT_SECONDS / 60 + 5,
      });
      for (const id of stale.abandoned) {
        await transitionSession(s, id, "syncing", { reason: "abandoned" });
        abandoned++;
      }
      for (const id of stale.expired) {
        await transitionSession(s, id, "failed", { code: "UPLOAD_ABANDONED" });
        expired++;
      }
      for (const id of stale.practiceOverdue) {
        await transitionSession(s, id, "completed", { reason: "time_limit" });
        practiceEnded++;
      }
      // D37: close live runs a crashed realtime process left open, adding what they spent to
      // the session (as LiveSession.finish would), so their reservation stops counting.
      for (const o of await listOrphanedLiveRuns(s, 5)) {
        const ended = await finishWorkflowRun(s, o.runId, "failed", "SESSION_ENDED", {
          from: ["running"],
        });
        await addSessionCost(
          s,
          o.sessionId,
          ended?.actualCostUsd ?? (await runLedgerCost(s, o.runId)),
        );
        await deleteWorkflowRun(s, o.runId);
        orphanedRuns++;
      }
    });
    // Spec 03 D15: completed sessions (including those the realtime service ended) that have no
    // analysis yet.
    if (deps.enqueueAssessment) {
      const waiting = await withWorkspace(deps.db, { workspaceId, userId: null }, (s) =>
        listSessionsAwaitingAssessment(s, { sinceHours: 48 }),
      );
      for (const id of waiting) {
        await deps.enqueueAssessment(workspaceId, id);
        analyses++;
      }
    }
  }
  deps.logger.info(
    { job: "session.sweep", abandoned, expired, practiceEnded, analyses, orphanedRuns },
    "session sweep done",
  );
  return { abandoned, expired, practiceEnded, analyses };
}
