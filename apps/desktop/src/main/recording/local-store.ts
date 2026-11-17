import { createCipheriv, createDecipheriv, createHash, randomBytes } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { Cipher } from "../token-store";

/**
 * The local recording store (spec 06 task 24.1, design "Local store and upload"). Per session:
 * a random 32-byte key kept through the OS key store, and per channel `c<idx>.enc` files with
 * AES-256-GCM (fresh 12-byte nonce, `sessionId|channel|idx` as additional data, layout
 * `nonce | ciphertext | tag`) and an atomic `manifest.json` with each chunk's plain size and
 * SHA-256. The session record waits here, encrypted too, until the server has it (24.5).
 */

export type Channel = "mic" | "system";
export type ChunkMeta = { idx: number; sizeBytes: number; sha256: string };
export type Manifest = { chunks: ChunkMeta[]; durationMs: number };
export type SessionMeta = {
  sessionId: string;
  workspaceId: string;
  /** The signed-in user's email; uploads resume only for the same user (D24). */
  userEmail: string;
  channels: Channel[];
  createdAt: string;
  endedAt: string | null;
};

const sha256 = (b: Uint8Array) => createHash("sha256").update(b).digest("hex");

export function encryptChunk(key: Buffer, aad: string, plain: Uint8Array): Buffer {
  const nonce = randomBytes(12);
  const c = createCipheriv("aes-256-gcm", key, nonce);
  c.setAAD(Buffer.from(aad));
  const body = Buffer.concat([c.update(plain), c.final()]);
  return Buffer.concat([nonce, body, c.getAuthTag()]);
}

/** Throws if the file was changed or belongs to another session, channel or index. */
export function decryptChunk(key: Buffer, aad: string, data: Buffer): Buffer {
  const nonce = data.subarray(0, 12);
  const tag = data.subarray(data.length - 16);
  const d = createDecipheriv("aes-256-gcm", key, nonce);
  d.setAAD(Buffer.from(aad));
  d.setAuthTag(tag);
  return Buffer.concat([d.update(data.subarray(12, data.length - 16)), d.final()]);
}

/** SHA-256 over the ordered chunk hashes, as the server computes it. */
export const manifestHash = (chunks: ChunkMeta[]) =>
  createHash("sha256")
    .update(
      [...chunks]
        .sort((a, b) => a.idx - b.idx)
        .map((c) => c.sha256)
        .join("\n"),
    )
    .digest("hex");

async function writeAtomic(path: string, data: string | Uint8Array) {
  const tmp = `${path}.tmp-${randomBytes(4).toString("hex")}`;
  await writeFile(tmp, data);
  await rename(tmp, path);
}

export class SessionStore {
  private key: Buffer | null = null;
  private manifests = new Map<Channel, Manifest>();
  private queue: Promise<unknown> = Promise.resolve();

  private constructor(
    readonly dir: string,
    readonly meta: SessionMeta,
    private readonly cipher: Cipher,
  ) {}

  static async create(base: string, meta: SessionMeta, cipher: Cipher): Promise<SessionStore> {
    if (!cipher.isAvailable()) throw new Error("secure storage unavailable");
    const dir = join(base, meta.sessionId);
    await mkdir(dir, { recursive: true });
    const key = randomBytes(32);
    await writeAtomic(join(dir, "key.bin"), cipher.encrypt(key.toString("base64")));
    await writeAtomic(join(dir, "session.json"), JSON.stringify(meta));
    const s = new SessionStore(dir, meta, cipher);
    s.key = key;
    for (const c of meta.channels) {
      await mkdir(join(dir, c), { recursive: true });
      s.manifests.set(c, { chunks: [], durationMs: 0 });
      await writeAtomic(join(dir, c, "manifest.json"), JSON.stringify(s.manifests.get(c)));
    }
    return s;
  }

  static async open(dir: string, cipher: Cipher): Promise<SessionStore> {
    const meta = JSON.parse(await readFile(join(dir, "session.json"), "utf8")) as SessionMeta;
    const s = new SessionStore(dir, meta, cipher);
    for (const c of meta.channels)
      s.manifests.set(
        c,
        JSON.parse(await readFile(join(dir, c, "manifest.json"), "utf8")) as Manifest,
      );
    return s;
  }

  /** Every session folder under `base` (ended or not), newest first. */
  static async list(base: string, cipher: Cipher): Promise<SessionStore[]> {
    const out: SessionStore[] = [];
    for (const name of await readdir(base).catch(() => [] as string[])) {
      if (!/^[0-9a-f-]{36}$/.test(name)) continue;
      const s = await SessionStore.open(join(base, name), cipher).catch(() => null);
      if (s) out.push(s);
    }
    return out.sort((a, b) => b.meta.createdAt.localeCompare(a.meta.createdAt));
  }

  private async getKey(): Promise<Buffer> {
    this.key ??= Buffer.from(
      this.cipher.decrypt(await readFile(join(this.dir, "key.bin"))),
      "base64",
    );
    return this.key;
  }

  private aad(channel: Channel, idx: number) {
    return `${this.meta.sessionId}|${channel}|${idx}`;
  }

  /** Appends one recorder chunk; writes are serialised so indexes stay in order. */
  addChunk(channel: Channel, plain: Uint8Array, durationMs: number): Promise<ChunkMeta> {
    const run = this.queue.then(async () => {
      const m = this.manifests.get(channel);
      if (!m) throw new Error("unknown channel");
      const idx = m.chunks.length;
      const enc = encryptChunk(await this.getKey(), this.aad(channel, idx), plain);
      await writeAtomic(join(this.dir, channel, `c${idx}.enc`), enc);
      const meta = { idx, sizeBytes: plain.byteLength, sha256: sha256(plain) };
      m.chunks.push(meta);
      m.durationMs += durationMs;
      await writeAtomic(join(this.dir, channel, "manifest.json"), JSON.stringify(m));
      return meta;
    });
    this.queue = run.catch(() => undefined);
    return run;
  }

  /** Waits for every pending write (End flushes before uploading). */
  async flush(): Promise<void> {
    await this.queue;
  }

  async readChunk(channel: Channel, idx: number): Promise<Buffer> {
    const data = await readFile(join(this.dir, channel, `c${idx}.enc`));
    const plain = decryptChunk(await this.getKey(), this.aad(channel, idx), data);
    const meta = this.manifests.get(channel)?.chunks[idx];
    if (!meta || sha256(plain) !== meta.sha256) throw new Error("chunk hash mismatch");
    return plain;
  }

  manifest(channel: Channel): Manifest {
    return this.manifests.get(channel) ?? { chunks: [], durationMs: 0 };
  }

  /** The session record, encrypted, until the server has stored it (24.5). */
  async saveRecord(record: object): Promise<void> {
    const enc = encryptChunk(
      await this.getKey(),
      `${this.meta.sessionId}|record`,
      Buffer.from(JSON.stringify(record)),
    );
    await writeAtomic(join(this.dir, "record.enc"), enc);
    this.meta.endedAt ??= new Date().toISOString();
    await writeAtomic(join(this.dir, "session.json"), JSON.stringify(this.meta));
  }

  async loadRecord(): Promise<object | null> {
    try {
      const data = await readFile(join(this.dir, "record.enc"));
      const plain = decryptChunk(await this.getKey(), `${this.meta.sessionId}|record`, data);
      return JSON.parse(plain.toString("utf8")) as object;
    } catch {
      return null;
    }
  }

  async markRecordSent(): Promise<void> {
    await rm(join(this.dir, "record.enc"), { force: true });
  }

  async ageMs(now = Date.now()): Promise<number> {
    return now - (await stat(join(this.dir, "session.json"))).mtimeMs;
  }

  /**
   * Deletes the audio and the key once the server confirms; keeps a small receipt (IDs, counts
   * and the manifest hashes) in `receipts/`.
   */
  async removeWithReceipt(receiptsDir: string): Promise<void> {
    await mkdir(receiptsDir, { recursive: true });
    await writeAtomic(
      join(receiptsDir, `${this.meta.sessionId}.json`),
      JSON.stringify({
        sessionId: this.meta.sessionId,
        workspaceId: this.meta.workspaceId,
        channels: Object.fromEntries(
          [...this.manifests].map(([c, m]) => [
            c,
            {
              chunks: m.chunks.length,
              manifestSha256: m.chunks.length ? manifestHash(m.chunks) : null,
            },
          ]),
        ),
        removedAt: new Date().toISOString(),
      }),
    );
    this.key = null;
    await rm(this.dir, { recursive: true, force: true });
  }
}
