import { randomUUID } from "node:crypto";
import { Writable } from "node:stream";
import type {} from "@ii/database/testing/global-setup";
import {
  createDatabase,
  getDocument,
  insertCandidate,
  insertDocument,
  insertMembership,
  insertWorkspace,
  updateDocument,
  upsertUser,
  withWorkspace,
} from "@ii/database";
import { CV_MIME } from "@ii/shared";
import { makeDocx, makePdf, SAMPLE_CV_LINES } from "@ii/shared/testing/cv-fixtures";
import { buildKey, createStorage, type Storage } from "@ii/storage";
import type {} from "@ii/storage/testing/global-setup";
import { JOBS } from "@ii/validation";
import { sql } from "drizzle-orm";
import pino from "pino";
import { fromDrizzle } from "pg-boss";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { processCandidateFilesDelete } from "../src/jobs/candidate-files-delete";
import { processCvExtract, processCvExtractFailed } from "../src/jobs/cv-extract";
import { startWorker, type RunningWorker } from "../src/worker";

/**
 * Spec 04 task 7.4–7.5: the `cv.extract` job on real PostgreSQL and SeaweedFS, with generated
 * PDF and DOCX fixtures. The upload side (route → storage → document row → job) is covered in
 * the web suite; here the same steps are done directly, then the running worker takes over.
 */

const urls = inject("db");
const storageConfig = inject("storage");

describe.skipIf(!storageConfig)("cv.extract job", () => {
  const app = createDatabase(urls.appUrl, { max: 4 });
  let storage: Storage;
  let worker: RunningWorker;
  let workspaceId: string;
  let candidateId: string;
  const logLines: string[] = [];
  const logger = pino(
    { level: "debug" },
    new Writable({
      write(chunk, _enc, cb) {
        logLines.push(String(chunk));
        cb();
      },
    }),
  );

  beforeAll(async () => {
    storage = createStorage(storageConfig!);
    worker = await startWorker({
      databaseUrl: urls.appUrl,
      storage: storageConfig!,
      healthPort: 0,
      logger,
    });
    const userId = await upsertUser(app.db, {
      authProviderId: `test|cv-${randomUUID()}`,
      email: `cv-${randomUUID().slice(0, 8)}@test.dev`,
    });
    workspaceId = randomUUID();
    candidateId = await withWorkspace(app.db, { workspaceId, userId }, async (s) => {
      await insertWorkspace(s, { name: "CV WS", slug: `cv-${workspaceId.slice(0, 8)}` });
      await insertMembership(s, { userId, role: "owner" });
      return (await insertCandidate(s, { fullName: "Jordan Sample", createdBy: userId })).id;
    });
  });

  afterAll(async () => {
    await worker.stop();
    storage.destroy();
    await app.close();
  });

  /** Store the file and create the document row + job in one transaction (as the route does). */
  async function upload(bytes: Uint8Array, mime: string, opts: { store?: boolean } = {}) {
    const documentId = randomUUID();
    const key = buildKey(workspaceId, "candidates", candidateId, "documents", documentId);
    if (opts.store !== false) {
      await storage.putObject({ workspaceId }, { key, body: bytes, contentType: mime });
    }
    const jobId = await withWorkspace(app.db, { workspaceId, userId: null }, async (s) => {
      const [owner] = await s.tx
        .execute<{ user_id: string }>(
          sql`SELECT user_id FROM workspace_memberships WHERE workspace_id = ${workspaceId} LIMIT 1`,
        )
        .then((r) => r.rows);
      await insertDocument(s, {
        id: documentId,
        candidateId,
        storageKey: key,
        mime,
        sizeBytes: bytes.byteLength,
        sha256: "0".repeat(64),
        originalName: "cv",
        uploadedBy: owner!.user_id,
      });
      return worker.boss.send(
        JOBS.cvExtract,
        { workspaceId, documentId },
        { db: fromDrizzle(s.tx, sql) },
      );
    });
    return { documentId, jobId: jobId! };
  }

  async function settled(documentId: string) {
    for (let i = 0; i < 80; i++) {
      const doc = await withWorkspace(app.db, { workspaceId, userId: null }, (s) =>
        getDocument(s, documentId),
      );
      if (doc && doc.status !== "uploaded" && doc.status !== "extracting") return doc;
      await new Promise((r) => setTimeout(r, 250));
    }
    throw new Error("document never settled");
  }

  async function parseJobsFor(documentId: string): Promise<number> {
    const res = await app.pool.query(
      `SELECT count(*)::int AS n FROM pgboss.job WHERE name = $1 AND data->>'documentId' = $2`,
      [JOBS.cvParse, documentId],
    );
    return res.rows[0].n as number;
  }

  it("extracts a PDF, stores normalised text and enqueues cv.parse", async () => {
    const { documentId } = await upload(makePdf(SAMPLE_CV_LINES), CV_MIME.pdf);
    const doc = await settled(documentId);
    expect(doc.status).toBe("extracted");
    expect(doc.errorCode).toBeNull();
    for (const line of SAMPLE_CV_LINES) expect(doc.extractedText).toContain(line);
    expect(await parseJobsFor(documentId)).toBe(1);
  });

  it("extracts a DOCX", async () => {
    const { documentId } = await upload(makeDocx(SAMPLE_CV_LINES), CV_MIME.docx);
    const doc = await settled(documentId);
    expect(doc.status).toBe("extracted");
    expect(doc.extractedText).toBe(SAMPLE_CV_LINES.join("\n"));
  });

  it("marks a PDF without text and a renamed text file as failed with safe codes", async () => {
    const empty = await upload(makePdf([]), CV_MIME.pdf);
    const renamed = await upload(new TextEncoder().encode("plain text, not a PDF"), CV_MIME.pdf);
    expect(await settled(empty.documentId)).toMatchObject({
      status: "extraction_failed",
      errorCode: "no_text",
      extractedText: null,
    });
    expect(await settled(renamed.documentId)).toMatchObject({
      status: "extraction_failed",
      errorCode: "content_mismatch",
    });
    expect(await parseJobsFor(empty.documentId)).toBe(0);
  });

  it("is idempotent: running the job again changes nothing and enqueues nothing", async () => {
    const { documentId, jobId } = await upload(makePdf(SAMPLE_CV_LINES), CV_MIME.pdf);
    const first = await settled(documentId);
    const deps = { db: app.db, storage, boss: worker.boss, logger };
    const again = await processCvExtract(deps, {
      id: jobId,
      data: { workspaceId, documentId },
      retryCount: 0,
      retryLimit: 3,
    });
    expect(again).toEqual({ outcome: "skipped_done" });
    const after = await withWorkspace(app.db, { workspaceId, userId: null }, (s) =>
      getDocument(s, documentId),
    );
    expect(after?.updatedAt).toEqual(first.updatedAt);
    expect(await parseJobsFor(documentId)).toBe(1);
  });

  it("retries a missing file, then marks it failed on the last attempt", async () => {
    // Not stored: the read fails like an unavailable storage server would.
    const documentId = randomUUID();
    const key = buildKey(workspaceId, "candidates", candidateId, "documents", documentId);
    await withWorkspace(app.db, { workspaceId, userId: null }, async (s) => {
      const owner = (
        await s.tx.execute<{ user_id: string }>(
          sql`SELECT user_id FROM workspace_memberships WHERE workspace_id = ${workspaceId} LIMIT 1`,
        )
      ).rows[0]!;
      await insertDocument(s, {
        id: documentId,
        candidateId,
        storageKey: key,
        mime: CV_MIME.pdf,
        sizeBytes: 10,
        sha256: "0".repeat(64),
        originalName: "cv.pdf",
        uploadedBy: owner.user_id,
      });
    });
    const deps = { db: app.db, storage, boss: worker.boss, logger };
    const job = { id: randomUUID(), data: { workspaceId, documentId } };
    await expect(
      processCvExtract(deps, { ...job, retryCount: 0, retryLimit: 3 }),
    ).rejects.toThrow();
    expect(await processCvExtract(deps, { ...job, retryCount: 3, retryLimit: 3 })).toEqual({
      outcome: "failed",
      code: "storage_unavailable",
    });
    expect(await settled(documentId)).toMatchObject({
      status: "extraction_failed",
      errorCode: "storage_unavailable",
    });
  });

  it("ignores invalid payloads and documents of another workspace", async () => {
    const deps = { db: app.db, storage, boss: worker.boss, logger };
    expect(
      await processCvExtract(deps, {
        id: "j1",
        data: { documentId: "x" },
        retryCount: 0,
        retryLimit: 3,
      }),
    ).toEqual({ outcome: "invalid_payload" });
    const { documentId } = await upload(makePdf(SAMPLE_CV_LINES), CV_MIME.pdf);
    await settled(documentId);
    // The same document ID under a different workspace is invisible (RLS): nothing happens.
    expect(
      await processCvExtract(deps, {
        id: "j2",
        data: { workspaceId: randomUUID(), documentId },
        retryCount: 0,
        retryLimit: 3,
      }),
    ).toEqual({ outcome: "skipped_missing" });
  });

  /** A document row without a stored file, in the given status. */
  async function documentRow(status: "uploaded" | "extracting" | "extracted" = "uploaded") {
    const documentId = randomUUID();
    await withWorkspace(app.db, { workspaceId, userId: null }, async (s) => {
      const owner = (
        await s.tx.execute<{ user_id: string }>(
          sql`SELECT user_id FROM workspace_memberships WHERE workspace_id = ${workspaceId} LIMIT 1`,
        )
      ).rows[0]!;
      await insertDocument(s, {
        id: documentId,
        candidateId,
        storageKey: buildKey(workspaceId, "candidates", candidateId, "documents", documentId),
        mime: CV_MIME.pdf,
        sizeBytes: 10,
        sha256: "0".repeat(64),
        originalName: "cv.pdf",
        uploadedBy: owner.user_id,
      });
      if (status !== "uploaded") await updateDocument(s, documentId, { status });
    });
    return documentId;
  }

  it("marks the document failed on the last attempt whatever the error", async () => {
    const documentId = await documentRow();
    const broken = {
      getObject: async () => {
        throw new TypeError("unexpected");
      },
    } as unknown as Storage;
    const deps = { db: app.db, storage: broken, boss: worker.boss, logger };
    const job = { id: randomUUID(), data: { workspaceId, documentId }, retryLimit: 3 };
    await expect(processCvExtract(deps, { ...job, retryCount: 1 })).rejects.toThrow("unexpected");
    expect(await processCvExtract(deps, { ...job, retryCount: 3 })).toEqual({
      outcome: "failed",
      code: "extraction_error",
    });
    expect(await settled(documentId)).toMatchObject({ errorCode: "extraction_error" });
  });

  it("decides the last attempt from the job's own retry limit", async () => {
    // A queue created by an older version had pg-boss's default limit; the job says so.
    const documentId = await documentRow();
    const deps = { db: app.db, storage, boss: worker.boss, logger };
    expect(
      await processCvExtract(deps, {
        id: randomUUID(),
        data: { workspaceId, documentId },
        retryCount: 2,
        retryLimit: 2,
      }),
    ).toEqual({ outcome: "failed", code: "storage_unavailable" });
  });

  it("dead-lettered extractions mark a stuck document failed and leave finished ones", async () => {
    const stuck = await documentRow("extracting");
    const done = await documentRow("extracted");
    const deps = { db: app.db, logger };
    expect(
      await processCvExtractFailed(deps, { id: "d1", data: { workspaceId, documentId: stuck } }),
    ).toEqual({ outcome: "failed" });
    expect(
      await processCvExtractFailed(deps, { id: "d2", data: { workspaceId, documentId: done } }),
    ).toEqual({ outcome: "skipped" });
    expect(await settled(stuck)).toMatchObject({
      status: "extraction_failed",
      errorCode: "extraction_timeout",
    });
  });

  it("applies the current queue settings to queues an older version created", async () => {
    await worker.boss.updateQueue(JOBS.cvExtract, { retryLimit: 2, deadLetter: null });
    const second = await startWorker({
      databaseUrl: urls.appUrl,
      storage: storageConfig!,
      healthPort: 0,
      logger,
    });
    try {
      const queue = await second.boss.getQueue(JOBS.cvExtract);
      expect(queue).toMatchObject({ retryLimit: 3, deadLetter: JOBS.cvExtractFailed });
    } finally {
      await second.stop();
    }
  });

  it("deletes a deleted candidate's whole folder, idempotently", async () => {
    const gone = randomUUID();
    const keys = ["documents/a", "documents/b"].map((p) =>
      buildKey(workspaceId, "candidates", gone, ...p.split("/")),
    );
    for (const key of keys) {
      await storage.putObject(
        { workspaceId },
        { key, body: makePdf(["x"]), contentType: CV_MIME.pdf },
      );
    }
    const deps = { storage, logger };
    const data = { workspaceId, candidateId: gone };
    expect(await processCandidateFilesDelete(deps, { id: "c1", data })).toEqual({
      outcome: "deleted",
      files: 2,
    });
    for (const key of keys) {
      await expect(storage.getObject({ workspaceId }, { key })).rejects.toThrow();
    }
    expect(await processCandidateFilesDelete(deps, { id: "c2", data })).toEqual({
      outcome: "deleted",
      files: 0,
    });
    expect(await processCandidateFilesDelete(deps, { id: "c3", data: { workspaceId } })).toEqual({
      outcome: "invalid_payload",
    });
  });

  it("never logs CV content", () => {
    const all = logLines.join("\n");
    expect(all).toContain("cv.extract done");
    for (const line of SAMPLE_CV_LINES) expect(all).not.toContain(line);
    expect(all).not.toContain("Jordan");
  });
});
