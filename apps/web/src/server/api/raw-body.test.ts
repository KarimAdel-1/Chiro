import { describe, expect, it } from "vitest";
import { readRawBody } from "./with-api";

const opts = { maxBytes: 10, types: ["application/pdf"] };
const req = (body: BodyInit | null, headers: Record<string, string>) =>
  new Request("http://localhost/api/x", { method: "POST", body, headers });

describe("readRawBody (spec 04 task 4.2)", () => {
  it("returns the bytes and normalised content type", async () => {
    const raw = await readRawBody(
      req("%PDF-1.7", { "content-type": "Application/PDF; x=1" }),
      opts,
    );
    expect(raw.contentType).toBe("application/pdf");
    expect(Buffer.from(raw.bytes).toString()).toBe("%PDF-1.7");
  });

  it("refuses other types with 415", async () => {
    await expect(
      readRawBody(req("x", { "content-type": "text/html" }), opts),
    ).rejects.toMatchObject({
      code: "UNSUPPORTED_FILE",
    });
    await expect(readRawBody(req("x", {}), opts)).rejects.toMatchObject({
      code: "UNSUPPORTED_FILE",
    });
  });

  it("refuses bodies over the limit, declared or actual, with 413", async () => {
    await expect(
      readRawBody(req("x", { "content-type": "application/pdf", "content-length": "11" }), opts),
    ).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
    await expect(
      readRawBody(req("0123456789A", { "content-type": "application/pdf" }), opts),
    ).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
  });

  it("stops reading a body without a declared length once it passes the limit", async () => {
    let pulled = 0;
    const stream = new ReadableStream<Uint8Array>({
      pull(controller) {
        pulled++;
        controller.enqueue(new Uint8Array(6)); // never ends on its own
      },
    });
    const chunked = new Request("http://localhost/api/x", {
      method: "POST",
      headers: { "content-type": "application/pdf" },
      body: stream,
      duplex: "half",
    } as RequestInit);
    await expect(readRawBody(chunked, opts)).rejects.toMatchObject({ code: "PAYLOAD_TOO_LARGE" });
    expect(pulled).toBeLessThan(5); // 10-byte limit, 6-byte chunks: stops after the 2nd chunk
  });

  it("refuses an empty body", async () => {
    await expect(
      readRawBody(req("", { "content-type": "application/pdf" }), opts),
    ).rejects.toMatchObject({
      code: "VALIDATION",
    });
  });
});
