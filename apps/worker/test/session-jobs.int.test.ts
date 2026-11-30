import { createHash } from "node:crypto";
import type {} from "@ii/database/testing/global-setup";
import {
  createDatabase,
  ensureMediaAsset,
  getCaptureSettings,
  getMediaAsset,
  getSession,
  insertConsent,
  insertInterview,
  recordChunks,
  startInterviewSession,
  storeSessionRecord,
  transitionSession,
  updateMediaAsset,
  withWorkspace,
  schema,
  type InterviewSession,
} from "@ii/database";
import { makeInterviewWorkspace, type InterviewWs } from "@ii/database/testing/interviews";
import { buildKey, createStorage, type Storage } from "@ii/storage";
import type {} from "@ii/storage/testing/global-setup";
import { eq, sql } from "drizzle-orm";
import fc from "fast-check";
import pino from "pino";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { insertPersona, startPracticeSession } from "@ii/database";
import {
  processMediaFinalize,
  processSessionFinalize,
  processSessionSweep,
} from "../src/jobs/sessions";

/** Spec 06 task 21.5: media.finalize, session.finalize and session.sweep on PostgreSQL + S3. */

const urls = inject("db");
const storageConfig = inject("storage");
const app = createDatabase(urls.appUrl, { max: 3 });
const db = app.db;
const logger = pino({ level: "silent" });
let W: InterviewWs;
let storage: Storage;

const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");
const inWs = <T>(fn: Parameters<typeof withWorkspace<T>>[2]) =>
  withWorkspace(db, { workspaceId: W.workspaceId, userId: W.interviewerId }, fn);

async function session(
  captureMode: "in_person" | "video_call" = "in_person",
): Promise<InterviewSession> {
  return inWs(async (s) => {
    const interview = await insertInterview(s, {
      applicationId: W.applicationId,
      rubricVersionId: W.versionId,
      roundType: "technical",
      scheduledAt: new Date(Date.now() + Math.random() * 1e10),
      plannedDurationMin: 60,
      createdBy: W.ownerId,
      interviewerIds: [W.interviewerId],
    });
    const { notice } = await getCaptureSettings(s);
    const consent = await insertConsent(s, {
      interviewId: interview.id,
      noticeVersionId: notice.id,
      consentMode: notice.consentMode,
      outcome: "confirmed",
      candidateAgreement: "agreed",
      recordedBy: W.interviewerId,
    });
    const r = await startInterviewSession(s, {
      interviewId: interview.id,
      consentId: consent.id,
      userId: W.interviewerId,
      captureMode,
      appVersion: "0.1.0",
      device: { os: "win32", arch: "x64" },
    });
    if ("error" in r) throw new Error(r.error);
    return r.session;
  });
}

async function upload(
  s: InterviewSession,
  parts: Uint8Array[],
  tamper?: number,
  channel: "mic" | "system" = "mic",
) {
  const prefix = buildKey(W.workspaceId, "candidates", W.candidateId, "sessions", s.id, channel);
  const asset = await inWs((sc) => ensureMediaAsset(sc, s.id, channel, `${prefix}/full`));
  await inWs((sc) =>
    recordChunks(
      sc,
      asset.id,
      parts.map((p, idx) => ({ idx, sizeBytes: p.byteLength, sha256: sha(p) })),
    ),
  );
  for (const [idx, p] of parts.entries()) {
    const body = idx === tamper ? new Uint8Array(p.byteLength).fill(7) : p;
    await storage.putObject(
      { workspaceId: W.workspaceId },
      { key: `${prefix}/c${idx}`, body, contentType: "audio/webm" },
    );
  }
  const manifest = createHash("sha256").update(parts.map(sha).join("\n")).digest("hex");
  await inWs((sc) =>
    updateMediaAsset(sc, asset.id, {
      chunkCount: parts.length,
      sizeBytes: parts.reduce((n, p) => n + p.byteLength, 0),
      durationMs: 20_000,
      manifestSha256: manifest,
    }),
  );
  return { asset, prefix };
}

const putChunk = (prefix: string, idx: number, body: Uint8Array) =>
  storage.putObject(
    { workspaceId: W.workspaceId },
    { key: `${prefix}/c${idx}`, body, contentType: "audio/webm" },
  );

describe.skipIf(!storageConfig)("session jobs", () => {
  beforeAll(async () => {
    storage = createStorage(storageConfig!);
    W = await makeInterviewWorkspace(db, `sj${Date.now()}`);
  });
  afterAll(async () => {
    storage?.destroy();
    await app.close();
  });

  it("verifies chunks, composes the full recording, deletes the chunks, then completes the session", async () => {
    const s = await session();
    const parts = [new Uint8Array([1, 2, 3, 4]), new Uint8Array([5, 6, 7])];
    const { asset, prefix } = await upload(s, parts);
    const finalize: string[] = [];
    const deps = {
      db,
      storage,
      logger,
      enqueueFinalize: async (_w: string, id: string) => void finalize.push(id),
    };
    expect(
      (
        await processMediaFinalize(deps, {
          id: "j1",
          data: { workspaceId: W.workspaceId, mediaAssetId: asset.id },
        })
      ).outcome,
    ).toBe("complete");
    expect([
      ...(await storage.getObject({ workspaceId: W.workspaceId }, { key: `${prefix}/full` })),
    ]).toEqual([1, 2, 3, 4, 5, 6, 7]);
    await expect(
      storage.getObject({ workspaceId: W.workspaceId }, { key: `${prefix}/c0` }),
    ).rejects.toThrow();
    expect(finalize).toEqual([s.id]);

    // The session completes only once its record is stored too.
    await inWs((sc) => transitionSession(sc, s.id, "syncing"));
    expect(
      (
        await processSessionFinalize(deps, {
          id: "j2",
          data: { workspaceId: W.workspaceId, sessionId: s.id },
        })
      ).outcome,
    ).toBe("waiting");
    await inWs((sc) =>
      storeSessionRecord(sc, s.id, {
        durationMs: 20_000,
        endedAt: new Date(),
        screenShareWarningAcknowledged: null,
        questionsAsked: 1,
        finalCoverage: [],
        audioQuality: { warnings: 0, codes: [] },
        record: {},
        appVersion: "0.1.0",
      }),
    );
    expect(
      (
        await processSessionFinalize(deps, {
          id: "j3",
          data: { workspaceId: W.workspaceId, sessionId: s.id },
        })
      ).outcome,
    ).toBe("completed");
    expect((await inWs((sc) => getSession(sc, s.id)))?.status).toBe("completed");
  });

  it("a video call waits for both channels: finishing the call audio first doesn't lock out the microphone", async () => {
    // The desktop uploads a video call's channels one after another (system, then mic). Before
    // the fix, the session completed as soon as the first finished, and the mic upload was refused.
    const s = await session("video_call");
    const deps = { db, storage, logger };
    await inWs((sc) => transitionSession(sc, s.id, "syncing"));
    await inWs((sc) =>
      storeSessionRecord(sc, s.id, {
        durationMs: 20_000,
        endedAt: new Date(),
        screenShareWarningAcknowledged: null,
        questionsAsked: 1,
        finalCoverage: [],
        audioQuality: { warnings: 0, codes: [] },
        record: {},
        appVersion: "0.1.0",
      }),
    );
    const system = await upload(
      s,
      [new Uint8Array([1, 2]), new Uint8Array([3])],
      undefined,
      "system",
    );
    const sysJob = {
      id: "vs",
      data: { workspaceId: W.workspaceId, mediaAssetId: system.asset.id },
    };
    expect((await processMediaFinalize(deps, sysJob)).outcome).toBe("complete");
    const fin = { id: "vf", data: { workspaceId: W.workspaceId, sessionId: s.id } };
    expect((await processSessionFinalize(deps, fin)).outcome).toBe("waiting");
    expect((await inWs((sc) => getSession(sc, s.id)))?.status).toBe("syncing");

    const mic = await upload(s, [new Uint8Array([4, 5, 6])], undefined, "mic");
    const micJob = { id: "vm", data: { workspaceId: W.workspaceId, mediaAssetId: mic.asset.id } };
    expect((await processMediaFinalize(deps, micJob)).outcome).toBe("complete");
    expect((await processSessionFinalize(deps, fin)).outcome).toBe("completed");
    expect((await inWs((sc) => getSession(sc, s.id)))?.status).toBe("completed");
  });

  it("lists a tampered chunk as missing, and completes once it's uploaded again", async () => {
    const s = await session();
    const parts = [new Uint8Array([9, 8]), new Uint8Array([7, 6, 5])];
    const { asset, prefix } = await upload(s, parts, 0);
    const deps = { db, storage, logger };
    const job = { id: "j", data: { workspaceId: W.workspaceId, mediaAssetId: asset.id } };
    expect(await processMediaFinalize(deps, job)).toMatchObject({
      outcome: "incomplete",
      missing: [0],
    });
    await putChunk(prefix, 0, parts[0]!);
    expect((await processMediaFinalize(deps, job)).outcome).toBe("complete");
    expect([
      ...(await storage.getObject({ workspaceId: W.workspaceId }, { key: `${prefix}/full` })),
    ]).toEqual([9, 8, 7, 6, 5]);
  });

  it("lists a tampered chunk as missing, and fails the channel after 5 attempts", async () => {
    const s = await session();
    const { asset } = await upload(s, [new Uint8Array([1, 1]), new Uint8Array([2, 2])], 1);
    const deps = { db, storage, logger };
    const first = await processMediaFinalize(deps, {
      id: "j",
      data: { workspaceId: W.workspaceId, mediaAssetId: asset.id },
    });
    expect(first).toMatchObject({ outcome: "incomplete", missing: [1] });
    for (let i = 0; i < 4; i++)
      await processMediaFinalize(deps, {
        id: "j",
        data: { workspaceId: W.workspaceId, mediaAssetId: asset.id },
      });
    const after = await inWs((sc) => getMediaAsset(sc, asset.id));
    expect(after).toMatchObject({ uploadStatus: "failed", failureCode: "UPLOAD_FAILED" });
  });

  it("sweeps a session with no client contact to syncing (abandoned)", async () => {
    const s = await session();
    await withWorkspace(db, { workspaceId: W.workspaceId, userId: null }, (sc) =>
      sc.tx
        .update(schema.interviewSessions)
        .set({ lastClientAt: sql`now() - interval '20 minutes'` })
        .where(eq(schema.interviewSessions.id, s.id)),
    );
    const res = await processSessionSweep({ db, logger });
    expect(res.abandoned).toBeGreaterThanOrEqual(1);
    expect(await inWs((sc) => getSession(sc, s.id))).toMatchObject({
      status: "syncing",
      endedReason: "abandoned",
    });

    // Still syncing 7 days later: failed with UPLOAD_ABANDONED.
    await withWorkspace(db, { workspaceId: W.workspaceId, userId: null }, (sc) =>
      sc.tx
        .update(schema.interviewSessions)
        .set({ updatedAt: sql`now() - interval '8 days'` })
        .where(eq(schema.interviewSessions.id, s.id)),
    );
    expect((await processSessionSweep({ db, logger })).expired).toBeGreaterThanOrEqual(1);
    expect(await inWs((sc) => getSession(sc, s.id))).toMatchObject({
      status: "failed",
      failureCode: "UPLOAD_ABANDONED",
    });
  });

  it("property: verification accepts exactly the uploaded bytes, in any upload order and after retries", async () => {
    await fc.assert(
      fc.asyncProperty(
        fc.array(fc.uint8Array({ minLength: 1, maxLength: 64 }), { minLength: 1, maxLength: 4 }),
        fc.integer({ min: 0, max: 1000 }),
        fc.option(fc.nat(), { nil: undefined }),
        async (parts, seed, badPick) => {
          const s = await session();
          const bad = badPick === undefined ? undefined : badPick % parts.length;
          // Upload in a shuffled order; one chunk may start out wrong.
          const order = parts
            .map((_, i) => i)
            .sort((a, b) => ((a * 31 + seed) % 7) - ((b * 31 + seed) % 7));
          const { asset, prefix } = await upload(s, parts, bad);
          for (const idx of order) if (idx !== bad) await putChunk(prefix, idx, parts[idx]!);
          const deps = { db, storage, logger };
          const job = { id: "p", data: { workspaceId: W.workspaceId, mediaAssetId: asset.id } };
          if (bad !== undefined) {
            const first = await processMediaFinalize(deps, job);
            if (first.outcome !== "incomplete" || first.missing?.join() !== String(bad))
              return false;
            await putChunk(prefix, bad, parts[bad]!);
          }
          if ((await processMediaFinalize(deps, job)).outcome !== "complete") return false;
          const full = await storage.getObject(
            { workspaceId: W.workspaceId },
            { key: `${prefix}/full` },
          );
          return Buffer.from(full).equals(Buffer.concat(parts));
        },
      ),
      { numRuns: 8 },
    );
  }, 120_000);

  it("ends a practice session left running past its time limit", async () => {
    const own = { workspaceId: W.workspaceId, userId: W.ownerId };
    const p = await withWorkspace(db, own, async (s) => {
      const persona = await insertPersona(s, {
        roleId: W.roleId,
        name: "Sam Rivera",
        seniority: "Senior",
        background: "Fictional.",
        strengths: [],
        gaps: [],
        profile: {},
        scriptedAnswers: ["Fine."],
        origin: "seed",
      });
      return startPracticeSession(s, {
        userId: W.ownerId,
        roleId: W.roleId,
        rubricVersionId: W.versionId,
        personaId: persona.id,
        weakSpots: [],
        retentionDays: 7,
      });
    });
    await withWorkspace(db, own, (sc) =>
      sc.tx
        .update(schema.interviewSessions)
        .set({ actualStartedAt: sql`now() - interval '40 minutes'` })
        .where(eq(schema.interviewSessions.id, p.id)),
    );
    expect((await processSessionSweep({ db, logger })).practiceEnded).toBeGreaterThanOrEqual(1);
    expect(await withWorkspace(db, own, (sc) => getSession(sc, p.id))).toMatchObject({
      status: "completed",
      endedReason: "time_limit",
    });
  });
});
