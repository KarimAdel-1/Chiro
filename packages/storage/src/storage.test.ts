import { describe, expect, it } from "vitest";
import { buildKey } from "./keys";
import { createStorage, MAX_TTL_SECONDS } from "./storage";

const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

// Signing is offline: no server is contacted, so these are plain unit tests.
const storage = createStorage({
  endpoint: "http://127.0.0.1:1",
  region: "us-east-1",
  bucket: "b",
  accessKeyId: "k",
  secretAccessKey: "s",
});

describe("signing rules", () => {
  it("signs a download for the caller's own key with a short expiry", async () => {
    const signed = await storage.signDownload({ workspaceId: A }, { key: buildKey(A, "cv.pdf") });
    const url = new URL(signed.url);
    expect(Number(url.searchParams.get("X-Amz-Expires"))).toBeLessThanOrEqual(MAX_TTL_SECONDS);
    expect(url.searchParams.get("X-Amz-Signature")).toBeTruthy();
  });

  it("refuses another workspace's key for both directions", async () => {
    const key = buildKey(B, "cv.pdf");
    await expect(storage.signDownload({ workspaceId: A }, { key })).rejects.toMatchObject({
      code: "KEY_OUT_OF_SCOPE",
    });
    await expect(
      storage.signUpload(
        { workspaceId: A },
        { key, contentType: "application/pdf", contentLength: 10 },
      ),
    ).rejects.toMatchObject({ code: "KEY_OUT_OF_SCOPE" });
  });

  it.each([0, -1, 901, 1.5])("refuses a lifetime of %s seconds", async (ttlSeconds) => {
    await expect(
      storage.signDownload({ workspaceId: A }, { key: buildKey(A, "x"), ttlSeconds }),
    ).rejects.toMatchObject({ code: "INVALID_TTL" });
  });

  it("refuses bad content types and sizes", async () => {
    const key = buildKey(A, "x");
    for (const [contentType, contentLength] of [
      ["not a type", 10],
      ["audio/webm", 0],
      ["audio/webm", 3 * 1024 ** 3],
    ] as const) {
      await expect(
        storage.signUpload({ workspaceId: A }, { key, contentType, contentLength }),
      ).rejects.toMatchObject({ code: "INVALID_UPLOAD" });
    }
  });
});
