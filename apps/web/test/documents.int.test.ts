import {
  createDatabase,
  deleteCandidate,
  getDocument,
  insertCandidate,
  listAuditEvents,
  withWorkspace,
} from "@ii/database";
import { CV_MAX_BYTES, CV_MIME } from "@ii/shared";
import { makeDocx, makePdf, SAMPLE_CV_LINES } from "@ii/shared/testing/cv-fixtures";
import { buildKey, createStorage, type Storage } from "@ii/storage";
import type {} from "@ii/storage/testing/global-setup";
import { createHash } from "node:crypto";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import * as urlRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/documents/[documentId]/url/route";
import * as documentsRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/documents/route";
import * as candidateRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/route";
import * as timelineRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/[candidateId]/timeline/route";
import * as candidatesRoute from "@/app/api/v1/workspaces/[workspaceId]/candidates/route";
import * as rolesRoute from "@/app/api/v1/workspaces/[workspaceId]/roles/route";
import { stopJobQueue } from "@/server/jobs";
import { uploadCv } from "@/server/services/documents";
import { call, makeWorkspace, type Member, type WorkspaceFixture } from "./helpers";

/** Spec 04 task 7.2–7.3, 7.5: CV upload route → storage → document row → job; signed view URL. */

const urls = inject("db");
const storageConfig = inject("storage");

describe.skipIf(!storageConfig)("CV upload and viewing", () => {
  const app = createDatabase(urls.appUrl, { max: 4 });
  let storage: Storage;
  let W: WorkspaceFixture;
  let candidateId: string;
  let hiddenCandidateId: string;

  const ws = () => ({ workspaceId: W.id });

  beforeAll(async () => {
    storage = createStorage(storageConfig!);
    W = await makeWorkspace(app.db, "docs");
    const role = await call(rolesRoute.POST, {
      as: W.members.owner,
      method: "POST",
      params: ws(),
      body: { title: "Backend Engineer", hiringManagerIds: [W.members.hiring_manager.userId] },
    });
    const add = (fullName: string, roleId?: string) =>
      call(candidatesRoute.POST, {
        as: W.members.owner,
        method: "POST",
        params: ws(),
        body: { fullName, roleId },
      });
    candidateId = (await add("Jordan Sample", role.body.role.id)).body.candidate.id;
    hiddenCandidateId = (await add("Not Assigned")).body.candidate.id;
  });

  afterAll(async () => {
    await stopJobQueue();
    storage.destroy();
    await app.close();
  });

  function upload(
    as: Member,
    bytes: Uint8Array,
    contentType: string,
    opts: { candidate?: string; name?: string } = {},
  ) {
    return call(documentsRoute.POST, {
      as,
      method: "POST",
      params: { ...ws(), candidateId: opts.candidate ?? candidateId },
      body: bytes,
      headers: {
        "content-type": contentType,
        ...(opts.name ? { "x-file-name": encodeURIComponent(opts.name) } : {}),
      },
    });
  }

  const docKey = (cid: string, documentId: string) =>
    buildKey(W.id, "candidates", cid, "documents", documentId);

  async function audit(action: string) {
    return withWorkspace(app.db, { workspaceId: W.id, userId: null }, async (s) =>
      (await listAuditEvents(s, { limit: 200 })).events.filter((e) => e.action === action),
    );
  }

  it("stores a PDF privately, records it with its checksum and enqueues extraction", async () => {
    const pdf = makePdf(SAMPLE_CV_LINES);
    const res = await upload(W.members.recruiter, pdf, CV_MIME.pdf, {
      name: "../../Jordan CV.pdf",
    });
    expect(res.status).toBe(201);
    const doc = res.body.document;
    expect(doc).toMatchObject({
      kind: "cv",
      mime: CV_MIME.pdf,
      sizeBytes: pdf.byteLength,
      originalName: "Jordan CV.pdf",
      status: "uploaded",
    });
    // The storage key never reaches the browser.
    expect(JSON.stringify(res.body)).not.toContain("workspaces/");

    const stored = await storage.getObject(
      { workspaceId: W.id },
      { key: docKey(candidateId, doc.id) },
    );
    expect(Buffer.from(stored).equals(Buffer.from(pdf))).toBe(true);

    const row = await withWorkspace(app.db, { workspaceId: W.id, userId: null }, (s) =>
      getDocument(s, doc.id),
    );
    expect(row?.sha256).toBe(createHash("sha256").update(pdf).digest("hex"));

    const jobs = await app.pool.query(
      `SELECT data FROM pgboss.job WHERE name = 'cv.extract' AND data->>'documentId' = $1`,
      [doc.id],
    );
    expect(jobs.rows.map((r) => r.data)).toEqual([{ workspaceId: W.id, documentId: doc.id }]);

    const [event] = (await audit("document.uploaded")).filter((e) => e.resourceId === doc.id);
    expect(event?.metadata).toEqual({ candidateId, mime: CV_MIME.pdf, sizeBytes: pdf.byteLength });

    const timeline = await call(timelineRoute.GET, {
      as: W.members.owner,
      params: { ...ws(), candidateId },
    });
    expect(timeline.body.events[0]).toMatchObject({
      kind: "document_uploaded",
      fileName: "Jordan CV.pdf",
    });
  });

  it("accepts a DOCX and defaults the file name", async () => {
    const res = await upload(W.members.owner, makeDocx(SAMPLE_CV_LINES), CV_MIME.docx);
    expect(res.status).toBe(201);
    expect(res.body.document).toMatchObject({ originalName: "cv.docx", status: "uploaded" });
  });

  it("refuses wrong content, wrong types and oversize files without storing anything", async () => {
    const before = await withWorkspace(
      app.db,
      { workspaceId: W.id, userId: null },
      async (s) => (await listAuditEvents(s, { limit: 200 })).events.length,
    );
    const renamed = new TextEncoder().encode("a text file renamed to cv.pdf");
    const mismatch = await upload(W.members.owner, renamed, CV_MIME.pdf, { name: "cv.pdf" });
    expect(mismatch.status).toBe(415);
    expect(mismatch.body.error.code).toBe("UNSUPPORTED_FILE");

    const pdfAsDocx = await upload(W.members.owner, makePdf(["x"]), CV_MIME.docx);
    expect(pdfAsDocx.status).toBe(415);

    const text = await upload(W.members.owner, renamed, "text/plain");
    expect(text.status).toBe(415);

    const big = new Uint8Array(CV_MAX_BYTES + 1);
    big.set(new TextEncoder().encode("%PDF-1.4"));
    const tooBig = await upload(W.members.owner, big, CV_MIME.pdf);
    expect(tooBig.status).toBe(413);

    const after = await withWorkspace(
      app.db,
      { workspaceId: W.id, userId: null },
      async (s) => (await listAuditEvents(s, { limit: 200 })).events.length,
    );
    expect(after).toBe(before);
    const detail = await call(candidateRoute.GET, {
      as: W.members.owner,
      params: { ...ws(), candidateId },
    });
    expect(detail.body.candidate.documents).toHaveLength(2); // the PDF and DOCX above only
  });

  it("only managers upload; hiring managers get 403", async () => {
    const res = await upload(W.members.hiring_manager, makePdf(["x"]), CV_MIME.pdf);
    expect(res.status).toBe(403);
  });

  it("deletes the stored file when recording the upload fails", async () => {
    const puts: string[] = [];
    const deletes: string[] = [];
    const undo: (() => Promise<void>)[] = [];
    await expect(
      withWorkspace(app.db, { workspaceId: W.id, userId: W.members.owner.userId }, async (s) => {
        const c = await insertCandidate(s, {
          fullName: "Gone Soon",
          createdBy: W.members.owner.userId,
        });
        // The candidate disappears between the check and the insert (e.g. deleted concurrently).
        const fake = {
          putObject: async (_ctx: unknown, input: { key: string }) => {
            puts.push(input.key);
            await deleteCandidate(s, c.id);
          },
          deleteObject: async (_ctx: unknown, input: { key: string }) => {
            deletes.push(input.key);
          },
        } as unknown as Storage;
        await uploadCv(
          s,
          "owner",
          fake,
          {
            candidateId: c.id,
            bytes: makePdf(["x"]),
            contentType: CV_MIME.pdf,
            fileName: "cv.pdf",
          },
          (fn) => void undo.push(fn),
        );
      }),
    ).rejects.toThrow();
    // The cleanup was registered before the write and nothing deleted yet...
    expect(puts).toHaveLength(1);
    expect(deletes).toEqual([]);
    // ...and it deletes exactly the stored object when the transaction rolls back
    // (withApi runs it then; api.int.test.ts covers handler errors and a failed COMMIT).
    for (const fn of undo) await fn();
    expect(deletes).toEqual(puts);
  });

  it("gives a short-lived signed link to the original and audits each view", async () => {
    const pdf = makePdf(SAMPLE_CV_LINES);
    const doc = (await upload(W.members.owner, pdf, CV_MIME.pdf)).body.document;
    const params = { ...ws(), candidateId, documentId: doc.id };

    const res = await call(urlRoute.GET, { as: W.members.hiring_manager, params });
    expect(res.status).toBe(200);
    expect(res.body.url).toMatch(/X-Amz-Signature=/);
    const ttl = new Date(res.body.expiresAt).getTime() - Date.now();
    expect(ttl).toBeGreaterThan(0);
    expect(ttl).toBeLessThanOrEqual(15 * 60 * 1000);

    const file = await fetch(res.body.url);
    expect(file.status).toBe(200);
    expect(Buffer.from(await file.arrayBuffer()).equals(Buffer.from(pdf))).toBe(true);

    const views = (await audit("document.viewed")).filter((e) => e.resourceId === doc.id);
    expect(views).toHaveLength(1);
    expect(JSON.stringify(views[0]?.metadata)).not.toMatch(/http|X-Amz/);
  });

  it("hides documents of candidates the hiring manager can't see, and of other candidates", async () => {
    const doc = (
      await upload(W.members.owner, makePdf(["x"]), CV_MIME.pdf, { candidate: hiddenCandidateId })
    ).body.document;
    const hidden = await call(urlRoute.GET, {
      as: W.members.hiring_manager,
      params: { ...ws(), candidateId: hiddenCandidateId, documentId: doc.id },
    });
    expect(hidden.status).toBe(404);
    // Right workspace, wrong candidate for this document.
    const mismatched = await call(urlRoute.GET, {
      as: W.members.owner,
      params: { ...ws(), candidateId, documentId: doc.id },
    });
    expect(mismatched.status).toBe(404);
  });

  it("enqueues deletion of the candidate's files in the same transaction as the rows", async () => {
    await upload(W.members.owner, makePdf(["x"]), CV_MIME.pdf, { candidate: hiddenCandidateId });
    const res = await call(candidateRoute.DELETE, {
      as: W.members.owner,
      method: "DELETE",
      params: { ...ws(), candidateId: hiddenCandidateId },
    });
    expect(res.status).toBe(204);
    // The worker deletes the whole folder (tested in apps/worker); here: the job exists.
    const jobs = await app.pool.query(
      `SELECT data FROM pgboss.job WHERE name = 'candidate.files.delete' AND data->>'candidateId' = $1`,
      [hiddenCandidateId],
    );
    expect(jobs.rows.map((r) => r.data)).toEqual([
      { workspaceId: W.id, candidateId: hiddenCandidateId },
    ]);
  });
});
