import type {} from "@ii/database/testing/global-setup";
import {
  addNote,
  createDatabase,
  ensureMediaAsset,
  getCaptureSettings,
  insertClaims,
  insertConsent,
  insertInterview,
  insertSegment,
  startInterviewSession,
  updateCaptureSettings,
  updateMediaAsset,
  withWorkspace,
  schema,
  type InterviewSession,
} from "@ii/database";
import { makeInterviewWorkspace, type InterviewWs } from "@ii/database/testing/interviews";
import { buildKey, createStorage, type Storage } from "@ii/storage";
import type {} from "@ii/storage/testing/global-setup";
import { and, eq, sql } from "drizzle-orm";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { processCandidateFilesDelete } from "../src/jobs/candidate-files-delete";
import { processRecordingRetention, processTranscriptRetention } from "../src/jobs/retention";

/**
 * Spec 06 task 28.4 on PostgreSQL + S3: only expired data is touched; a second run changes
 * nothing; a retention change applies to existing data; purged transcripts keep their rows so
 * references stay valid; the candidate's storage folder includes its session recordings.
 */

const urls = inject("db");
const storageConfig = inject("storage");
const app = createDatabase(urls.appUrl, { max: 3 });
const db = app.db;
const logger = pino({ level: "silent" });
let W: InterviewWs;
let storage: Storage;
const inWs = <T>(fn: Parameters<typeof withWorkspace<T>>[2]) =>
  withWorkspace(db, { workspaceId: W.workspaceId, userId: W.interviewerId }, fn);

async function endedSession(daysAgo: number): Promise<InterviewSession> {
  const s = await inWs(async (sc) => {
    const interview = await insertInterview(sc, {
      applicationId: W.applicationId,
      rubricVersionId: W.versionId,
      roundType: "technical",
      scheduledAt: new Date(Date.now() + Math.random() * 1e10),
      plannedDurationMin: 60,
      createdBy: W.ownerId,
      interviewerIds: [W.interviewerId],
    });
    const { notice } = await getCaptureSettings(sc);
    const consent = await insertConsent(sc, {
      interviewId: interview.id,
      noticeVersionId: notice.id,
      consentMode: notice.consentMode,
      outcome: "confirmed",
      candidateAgreement: "agreed",
      recordedBy: W.interviewerId,
    });
    const r = await startInterviewSession(sc, {
      interviewId: interview.id,
      consentId: consent.id,
      userId: W.interviewerId,
      captureMode: "video_call",
      appVersion: "0.1.0",
      device: { os: "win32", arch: "x64" },
    });
    if ("error" in r) throw new Error(r.error);
    return r.session;
  });
  await inWs(async (sc) => {
    const { segment } = await insertSegment(sc, s.id, {
      seq: 1,
      channel: "system",
      speaker: "system",
      startMs: 0,
      endMs: 2000,
      text: "I led the checkout team of five.",
    });
    await insertClaims(sc, s.id, 1, [
      {
        kind: "team_size",
        subject: "checkout team",
        value: "5",
        quote: "team of five",
        segmentIds: [segment.id],
        atMs: 0,
      },
    ]);
    await addNote(sc, s.id, {
      id: crypto.randomUUID(),
      kind: "note",
      atMs: 1000,
      text: "Ask about load tests.",
      authorId: W.interviewerId,
    });
    await sc.tx
      .update(schema.interviewSessions)
      .set({ endedAt: sql`now() - make_interval(days => ${daysAgo})` })
      .where(eq(schema.interviewSessions.id, s.id));
  });
  return s;
}

async function recording(s: InterviewSession) {
  const key = buildKey(W.workspaceId, "candidates", W.candidateId, "sessions", s.id, "mic", "full");
  await storage.putObject(
    { workspaceId: W.workspaceId },
    { key, body: new Uint8Array([0x1a, 0x45, 0xdf, 0xa3]), contentType: "audio/webm" },
  );
  const asset = await inWs((sc) => ensureMediaAsset(sc, s.id, "mic", key));
  await inWs((sc) => updateMediaAsset(sc, asset.id, { uploadStatus: "complete" }));
  return { asset, key };
}

const audits = (action: string) =>
  inWs((sc) =>
    sc.tx
      .select()
      .from(schema.auditEvents)
      .where(
        and(
          eq(schema.auditEvents.workspaceId, W.workspaceId),
          eq(schema.auditEvents.action, action),
        ),
      ),
  );

describe.skipIf(!storageConfig)("retention jobs", () => {
  beforeAll(async () => {
    storage = createStorage(storageConfig!);
    W = await makeInterviewWorkspace(db, `rt${Date.now()}`);
  });
  afterAll(async () => {
    storage?.destroy();
    await app.close();
  });

  it("deletes only recordings past the retention, once, and audits each", async () => {
    // Defaults: recordings 90 days, transcripts 365 days.
    const old = await endedSession(100);
    const recent = await endedSession(2);
    const a = await recording(old);
    const b = await recording(recent);
    const first = await processRecordingRetention({ db, storage, logger });
    expect(first.deleted).toBeGreaterThanOrEqual(1);
    await expect(
      storage.getObject({ workspaceId: W.workspaceId }, { key: a.key }),
    ).rejects.toThrow();
    expect(await storage.getObject({ workspaceId: W.workspaceId }, { key: b.key })).toBeTruthy();
    const rows = await inWs((sc) =>
      sc.tx.select().from(schema.mediaAssets).where(eq(schema.mediaAssets.sessionId, old.id)),
    );
    expect(rows[0]!.deletedAt).not.toBeNull();
    expect((await audits("recording.deleted")).filter((x) => x.resourceId === old.id)).toHaveLength(
      1,
    );
    const second = await processRecordingRetention({ db, storage, logger });
    expect(second.deleted).toBe(0);
    expect((await audits("recording.deleted")).filter((x) => x.resourceId === old.id)).toHaveLength(
      1,
    );
  });

  it("purges transcript text after a retention change, keeps the rows, and runs once", async () => {
    const s = await endedSession(40);
    expect((await processTranscriptRetention({ db, logger })).sessions).toBe(0);
    // An owner shortens the transcript retention: it applies to existing data.
    await inWs(async (sc) => {
      const cur = await getCaptureSettings(sc);
      await updateCaptureSettings(sc, {
        noticeText: cur.notice.noticeText,
        readAloudScript: cur.notice.readAloudScript,
        invitationLine: cur.notice.invitationLine,
        consentMode: cur.notice.consentMode,
        recordingEnabled: cur.notice.recordingEnabled,
        recordingRetentionDays: cur.recordingRetentionDays,
        transcriptRetentionDays: 30,
        practiceRetentionDays: cur.practiceRetentionDays,
        practiceSessionCapUsd: cur.practiceSessionCapUsd,
        practiceDailyCapUsd: cur.practiceDailyCapUsd,
        liveMinutesQuotaMonth: cur.liveMinutesQuotaMonth,
        sessionMaxMinutes: cur.sessionMaxMinutes,
      });
    });
    const r = await processTranscriptRetention({ db, logger });
    expect(r.sessions).toBeGreaterThanOrEqual(1);
    const [seg] = await inWs((sc) =>
      sc.tx
        .select()
        .from(schema.transcriptSegments)
        .where(eq(schema.transcriptSegments.sessionId, s.id)),
    );
    expect(seg).toMatchObject({ text: null, originalText: null });
    expect(seg!.purgedAt).not.toBeNull();
    const [claim] = await inWs((sc) =>
      sc.tx.select().from(schema.sessionClaims).where(eq(schema.sessionClaims.sessionId, s.id)),
    );
    // The claim still points at the (blanked) segment: references stay valid.
    expect(claim).toMatchObject({ quote: null, subject: null, value: null, segmentIds: [seg!.id] });
    const [note] = await inWs((sc) =>
      sc.tx.select().from(schema.sessionNotes).where(eq(schema.sessionNotes.sessionId, s.id)),
    );
    expect(note!.text).toBeNull();
    const purged = await audits("transcript.purged");
    expect(purged.length).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(purged.map((p) => p.metadata))).not.toMatch(/checkout|load tests/);
    expect((await processTranscriptRetention({ db, logger })).sessions).toBe(0);
  });

  it("the candidate's folder delete also removes its session recordings (Req 28.4)", async () => {
    const s = await endedSession(1);
    const { key } = await recording(s);
    const r = await processCandidateFilesDelete(
      { storage, logger },
      { id: "j", data: { workspaceId: W.workspaceId, candidateId: W.candidateId } },
    );
    expect(r.outcome).toBe("deleted");
    await expect(storage.getObject({ workspaceId: W.workspaceId }, { key })).rejects.toThrow();
  });
});
