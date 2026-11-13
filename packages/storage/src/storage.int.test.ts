import { afterAll, beforeAll, describe, expect, inject, it, vi } from "vitest";
import { buildKey } from "./keys";
import { createStorage, type Storage } from "./storage";

const config = inject("storage");
const A = { workspaceId: "11111111-1111-4111-8111-111111111111" };
const B = { workspaceId: "22222222-2222-4222-8222-222222222222" };

describe.skipIf(!config)("private storage against a real S3 server", () => {
  let storage: Storage;
  const body = Buffer.from("candidate-cv-bytes");

  beforeAll(() => {
    storage = createStorage(config!);
  });
  afterAll(() => storage.destroy());

  it("reports ready when the bucket exists", async () => {
    expect(await storage.ping()).toBe(true);
  });

  it("refuses an unsigned GET", async () => {
    const key = buildKey(A.workspaceId, "unsigned.txt");
    const up = await storage.signUpload(A, {
      key,
      contentType: "text/plain",
      contentLength: body.length,
    });
    expect(
      (await fetch(up.url, { method: "PUT", headers: { "content-type": "text/plain" }, body })).ok,
    ).toBe(true);

    const res = await fetch(`${config!.endpoint}/${config!.bucket}/${key}`);
    expect(res.status).toBeGreaterThanOrEqual(400);
    expect(await res.text()).not.toContain("candidate-cv-bytes");
  });

  it("round-trips a signed upload and download", async () => {
    const key = buildKey(A.workspaceId, "cv", "roundtrip.txt");
    const up = await storage.signUpload(A, {
      key,
      contentType: "text/plain",
      contentLength: body.length,
    });
    const put = await fetch(up.url, {
      method: "PUT",
      headers: { "content-type": "text/plain" },
      body,
    });
    expect(put.ok).toBe(true);

    const down = await storage.signDownload(A, { key });
    const got = await fetch(down.url);
    expect(got.status).toBe(200);
    expect(Buffer.from(await got.arrayBuffer()).equals(body)).toBe(true);
  });

  it("rejects an upload larger than the size that was signed", async () => {
    const key = buildKey(A.workspaceId, "too-big.txt");
    const up = await storage.signUpload(A, { key, contentType: "text/plain", contentLength: 5 });
    const res = await fetch(up.url, {
      method: "PUT",
      headers: { "content-type": "text/plain" },
      body,
    });
    expect(res.ok).toBe(false);
  });

  it("refuses to sign another workspace's key", async () => {
    const key = buildKey(B.workspaceId, "secret.txt");
    await expect(storage.signDownload(A, { key })).rejects.toMatchObject({
      code: "KEY_OUT_OF_SCOPE",
    });
  });

  it("puts, gets and deletes objects server-side", async () => {
    const key = buildKey(A.workspaceId, "candidates", "c1", "documents", "d1");
    await storage.putObject(A, { key, body, contentType: "application/pdf" });
    expect(Buffer.from(await storage.getObject(A, { key })).equals(body)).toBe(true);
    await storage.deleteObject(A, { key });
    await expect(storage.getObject(A, { key })).rejects.toMatchObject({ code: "IO" });
    await storage.deleteObject(A, { key }); // idempotent
  });

  it("deletes everything under a prefix, and only that", async () => {
    const keep = buildKey(A.workspaceId, "candidates", "keep", "documents", "k");
    await storage.putObject(A, { key: keep, body, contentType: "text/plain" });
    for (const id of ["x1", "x2", "x3"]) {
      await storage.putObject(A, {
        key: buildKey(A.workspaceId, "candidates", "gone", "documents", id),
        body,
        contentType: "text/plain",
      });
    }
    const n = await storage.deletePrefix(A, `workspaces/${A.workspaceId}/candidates/gone/`);
    expect(n).toBe(3);
    expect(Buffer.from(await storage.getObject(A, { key: keep })).equals(body)).toBe(true);
  });

  it("refuses server-side access to another workspace's keys", async () => {
    const key = buildKey(B.workspaceId, "candidates", "c", "documents", "d");
    await expect(
      storage.putObject(A, { key, body, contentType: "text/plain" }),
    ).rejects.toMatchObject({
      code: "KEY_OUT_OF_SCOPE",
    });
    await expect(storage.getObject(A, { key })).rejects.toMatchObject({ code: "KEY_OUT_OF_SCOPE" });
    await expect(storage.deleteObject(A, { key })).rejects.toMatchObject({
      code: "KEY_OUT_OF_SCOPE",
    });
    await expect(storage.deletePrefix(A, `workspaces/${B.workspaceId}/`)).rejects.toMatchObject({
      code: "KEY_OUT_OF_SCOPE",
    });
    await expect(storage.deletePrefix(A, `workspaces/${A.workspaceId}`)).rejects.toMatchObject({
      code: "INVALID_KEY",
    });
  });

  it("logs nothing while signing and transferring", async () => {
    const spies = (["log", "info", "warn", "error", "debug"] as const).map((m) =>
      vi.spyOn(console, m).mockImplementation(() => {}),
    );
    try {
      const key = buildKey(A.workspaceId, "quiet.txt");
      const up = await storage.signUpload(A, {
        key,
        contentType: "text/plain",
        contentLength: body.length,
      });
      await fetch(up.url, { method: "PUT", headers: { "content-type": "text/plain" }, body });
      await storage.signDownload(A, { key });
      for (const spy of spies) expect(spy).not.toHaveBeenCalled();
    } finally {
      spies.forEach((s) => s.mockRestore());
    }
  });
});
