import { createHash, randomUUID } from "node:crypto";
import { mkdtemp, readFile, readdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { ApiError, type ApiClient } from "../src/main/api";
import { SessionStore, decryptChunk, manifestHash } from "../src/main/recording/local-store";
import { Uploader } from "../src/main/recording/uploader";

/**
 * Spec 06 task 24.6: a tampered chunk fails decryption; a killed upload resumes with only the
 * missing chunks; the local copy stays until the server confirms and is gone after.
 */

const cipher = {
  isAvailable: () => true,
  encrypt: (s: string) => Buffer.from(s).reverse(),
  decrypt: (b: Buffer) => Buffer.from(b).reverse().toString(),
};
const sha = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

async function newStore(channels: ("mic" | "system")[] = ["mic"]) {
  const base = await mkdtemp(join(tmpdir(), "kiviro-rec-"));
  const store = await SessionStore.create(
    base,
    {
      sessionId: randomUUID(),
      workspaceId: randomUUID(),
      userEmail: "ada@example.com",
      channels,
      createdAt: new Date().toISOString(),
      endedAt: null,
    },
    cipher,
  );
  return { base, store };
}

/** The server and storage in memory, with the real rules: verified chunks come back "stored". */
function fakeServer(opts: { failPutsAfter?: number } = {}) {
  const expected = new Map<string, string>(); // `${channel}/${idx}` → sha
  const objects = new Map<string, Buffer>();
  const verified = new Set<string>();
  const puts: string[] = [];
  const records: unknown[] = [];
  let completed = new Map<string, string>();
  let putCount = 0;
  const api: ApiClient = {
    async post<T>(path: string, body: unknown): Promise<T> {
      const m = path.match(/\/media\/(mic|system)\/(chunks|complete)$/);
      if (path.endsWith("/record")) {
        records.push(body);
        return { stored: true } as T;
      }
      if (m?.[2] === "chunks") {
        const b = body as { chunks: { idx: number; sha256: string }[] };
        return {
          chunks: b.chunks.map((c) => {
            const k = `${m[1]}/${c.idx}`;
            expected.set(k, c.sha256);
            return verified.has(k)
              ? { idx: c.idx, state: "stored" }
              : { idx: c.idx, state: "upload", url: `https://storage.test/${k}`, expiresAt: "" };
          }),
        } as T;
      }
      if (m?.[2] === "complete") {
        completed = new Map(completed).set(
          m[1]!,
          (body as { manifestSha256: string }).manifestSha256,
        );
        return {} as T;
      }
      throw new ApiError(404, "NOT_FOUND", "no");
    },
    async get<T>(path: string): Promise<T> {
      const channel = path.match(/\/media\/(mic|system)$/)![1]!;
      const keys = [...expected.keys()].filter((k) => k.startsWith(`${channel}/`));
      const missing: number[] = [];
      for (const k of keys) {
        const obj = objects.get(k);
        if (obj && sha(obj) === expected.get(k)) verified.add(k);
        else missing.push(Number(k.split("/")[1]));
      }
      const manifest = completed.get(channel) ?? null;
      return {
        channel,
        uploadStatus: manifest && !missing.length ? "complete" : "uploading",
        verified: keys.length - missing.length,
        missing,
        manifestSha256: manifest,
      } as T;
    },
  };
  const put = async (url: string, body: Buffer) => {
    putCount++;
    if (opts.failPutsAfter !== undefined && putCount > opts.failPutsAfter)
      throw new ApiError(0, "NETWORK", "offline");
    const k = url.replace("https://storage.test/", "");
    puts.push(k);
    objects.set(k, Buffer.from(body));
    return { ok: true, status: 200 };
  };
  return { api, put, puts, objects, records, verified };
}

describe("local store (24.1)", () => {
  it("encrypts each chunk, and a changed file fails to decrypt", async () => {
    const { store } = await newStore();
    const plain = Buffer.from("webm-bytes-0123456789");
    await store.addChunk("mic", plain, 10_000);
    const file = join(store.dir, "mic", "c0.enc");
    const raw = await readFile(file);
    expect(raw.includes(plain)).toBe(false);
    expect(await store.readChunk("mic", 0)).toEqual(plain);
    raw[20] = raw[20]! ^ 0xff;
    await writeFile(file, raw);
    await expect(store.readChunk("mic", 0)).rejects.toThrow();
    // Moved to another index or session: the additional data no longer matches.
    const key = Buffer.alloc(32);
    expect(() => decryptChunk(key, "x|mic|1", raw)).toThrow();
  });

  it("keeps the manifest in step and reopens after a restart", async () => {
    const { base, store } = await newStore(["mic", "system"]);
    await Promise.all([
      store.addChunk("mic", Buffer.from("a"), 10_000),
      store.addChunk("mic", Buffer.from("b"), 10_000),
      store.addChunk("system", Buffer.from("c"), 10_000),
    ]);
    const again = (await SessionStore.list(base, cipher))[0]!;
    expect(again.manifest("mic").chunks.map((c) => c.idx)).toEqual([0, 1]);
    expect(again.manifest("mic").durationMs).toBe(20_000);
    expect(await again.readChunk("mic", 1)).toEqual(Buffer.from("b"));
  });
});

describe("uploader (24.2, 24.5)", () => {
  it("uploads, keeps the local copy until the server confirms, then deletes it", async () => {
    const { base, store } = await newStore();
    for (let i = 0; i < 3; i++) await store.addChunk("mic", Buffer.from(`chunk-${i}`), 10_000);
    await store.saveRecord({ consentId: randomUUID(), durationMs: 30_000 });
    const srv = fakeServer();
    const states: string[] = [];
    const up = new Uploader({
      api: srv.api,
      put: srv.put,
      sleep: async () => undefined,
      receiptsDir: join(base, "receipts"),
      onProgress: (p) => states.push(p.state),
    });
    expect(await up.run(store)).toBe("complete");
    expect(srv.records).toHaveLength(1);
    expect([...srv.puts].sort()).toEqual(["mic/0", "mic/1", "mic/2"]);
    expect(states.at(-1)).toBe("complete");
    expect((await readdir(base)).sort()).toEqual(["receipts"]);
    const receipt = JSON.parse(
      await readFile(join(base, "receipts", `${store.meta.sessionId}.json`), "utf8"),
    );
    expect(receipt.channels.mic.manifestSha256).toBe(manifestHash(store.manifest("mic").chunks));
  });

  it("after a killed upload, resumes with only the chunks the server is missing", async () => {
    const { base, store } = await newStore();
    for (let i = 0; i < 5; i++) await store.addChunk("mic", Buffer.from(`part-${i}`), 10_000);
    const first = fakeServer({ failPutsAfter: 2 });
    const up1 = new Uploader({
      api: first.api,
      put: first.put,
      sleep: async () => undefined,
      receiptsDir: join(base, "receipts"),
    });
    expect(await up1.run(store)).toBe("waiting");
    // The local copy is still there.
    expect((await readdir(join(store.dir, "mic"))).filter((f) => f.endsWith(".enc"))).toHaveLength(
      5,
    );
    // The server verified what arrived; the next run uploads the rest only.
    await first.api.get(`/x/media/mic`);
    first.puts.length = 0;
    const second = {
      ...first,
      put: async (url: string, body: Buffer) => {
        first.puts.push(url.replace("https://storage.test/", ""));
        first.objects.set(url.replace("https://storage.test/", ""), Buffer.from(body));
        return { ok: true, status: 200 };
      },
    };
    const reopened = (await SessionStore.list(base, cipher))[0]!;
    const up2 = new Uploader({
      api: second.api,
      put: second.put,
      sleep: async () => undefined,
      receiptsDir: join(base, "receipts"),
    });
    expect(await up2.run(reopened)).toBe("complete");
    // Two at a time, so the order within a pair can vary.
    expect([...first.puts].sort()).toEqual(["mic/2", "mic/3", "mic/4"]);
  });

  it("re-uploads a chunk storage lost, and waits on the record while offline", async () => {
    const { base, store } = await newStore();
    for (let i = 0; i < 2; i++) await store.addChunk("mic", Buffer.from(`x-${i}`), 10_000);
    const srv = fakeServer();
    let lostOnce = false;
    const put = async (url: string, body: Buffer) => {
      const r = await srv.put(url, body);
      if (!lostOnce && url.endsWith("mic/1")) {
        lostOnce = true;
        srv.objects.set("mic/1", Buffer.from("garbage"));
      }
      return r;
    };
    const up = new Uploader({
      api: srv.api,
      put,
      sleep: async () => undefined,
      receiptsDir: join(base, "receipts"),
    });
    expect(await up.run(store)).toBe("complete");
    expect(srv.puts.filter((k) => k === "mic/1")).toHaveLength(2);

    const offline = await newStore();
    await offline.store.saveRecord({ consentId: randomUUID() });
    const down = new Uploader({
      api: {
        post: async () => {
          throw new ApiError(0, "NETWORK", "offline");
        },
        get: async () => ({}) as never,
      },
      put: srv.put,
      receiptsDir: join(offline.base, "receipts"),
    });
    expect(await down.run(offline.store)).toBe("waiting");
    expect(await offline.store.loadRecord()).not.toBeNull();
  });
});
