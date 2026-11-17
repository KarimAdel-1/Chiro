import type { ApiClient } from "../api";
import { ApiError } from "../api";
import { manifestHash, type Channel, type SessionStore } from "./local-store";

/**
 * The upload loop (spec 06 task 24.2, design "Local store and upload"). Per channel: ask for
 * chunk URLs in batches of 20, decrypt each chunk in memory and PUT it straight to storage (two at
 * a time), send the manifest, then poll until the server has verified everything, re-uploading
 * what it lists as missing. Only when the server says `complete` with the same manifest hash is
 * the local copy deleted. The session record goes first and is resent until stored.
 */

type ChunkAnswer =
  | { idx: number; state: "upload"; url: string; expiresAt: string }
  | { idx: number; state: "stored" };
type MediaState = {
  channel: Channel;
  uploadStatus: "uploading" | "complete" | "failed";
  verified: number;
  missing: number[];
  manifestSha256: string | null;
};

export type UploadProgress = {
  sessionId: string;
  uploaded: number;
  total: number;
  state: "uploading" | "complete" | "failed" | "waiting";
};

export type UploaderDeps = {
  api: ApiClient;
  /** PUT to a presigned URL; injected so tests use a stub. */
  put: (url: string, body: Buffer) => Promise<{ ok: boolean; status: number }>;
  sleep?: (ms: number) => Promise<void>;
  onProgress?: (p: UploadProgress) => void;
  receiptsDir: string;
  pollMs?: number;
  maxPolls?: number;
};

export class Uploader {
  constructor(private readonly deps: UploaderDeps) {}

  private sleep(ms: number) {
    return this.deps.sleep ? this.deps.sleep(ms) : new Promise((r) => setTimeout(r, ms));
  }

  private base(store: SessionStore) {
    return `/workspaces/${store.meta.workspaceId}/sessions/${store.meta.sessionId}`;
  }

  /** Sends the stored record if it's still waiting (24.5). Returns false while offline. */
  async sendRecord(store: SessionStore): Promise<boolean> {
    const record = await store.loadRecord();
    if (!record) return true;
    try {
      await this.deps.api.post(`${this.base(store)}/record`, record);
      await store.markRecordSent();
      return true;
    } catch (e) {
      if (
        e instanceof ApiError &&
        e.status >= 400 &&
        e.status < 500 &&
        e.status !== 401 &&
        e.status !== 429
      ) {
        // The server refused it for good (e.g. CONSENT_MISMATCH); keep nothing that can't go.
        await store.markRecordSent();
        return true;
      }
      return false;
    }
  }

  private async uploadIdx(
    store: SessionStore,
    channel: Channel,
    idxs: number[],
    done: Set<number>,
  ) {
    const m = store.manifest(channel);
    for (let i = 0; i < idxs.length; i += 20) {
      const batch = idxs.slice(i, i + 20).map((idx) => m.chunks[idx]!);
      const res = await this.deps.api.post<{ chunks: ChunkAnswer[] }>(
        `${this.base(store)}/media/${channel}/chunks`,
        { chunks: batch },
      );
      const todo = res.chunks.filter((c): c is Extract<ChunkAnswer, { state: "upload" }> => {
        if (c.state === "stored") done.add(c.idx);
        return c.state === "upload";
      });
      // Two uploads at a time.
      for (let k = 0; k < todo.length; k += 2) {
        await Promise.all(
          todo.slice(k, k + 2).map(async (c) => {
            const body = await store.readChunk(channel, c.idx);
            const r = await this.deps.put(c.url, body);
            if (!r.ok) throw new ApiError(r.status, "UPLOAD_FAILED", "A chunk didn't upload.");
            done.add(c.idx);
          }),
        );
      }
    }
  }

  /** Uploads one channel until the server confirms it. Returns its final state. */
  async uploadChannel(
    store: SessionStore,
    channel: Channel,
    progress: () => void,
    done: Set<number>,
  ): Promise<"complete" | "failed"> {
    const m = store.manifest(channel);
    if (!m.chunks.length) return "complete";
    await this.uploadIdx(
      store,
      channel,
      m.chunks.map((c) => c.idx),
      done,
    );
    progress();
    const local = manifestHash(m.chunks);
    const complete = async () => {
      try {
        await this.deps.api.post(`${this.base(store)}/media/${channel}/complete`, {
          chunkCount: m.chunks.length,
          sizeBytes: m.chunks.reduce((n, c) => n + c.sizeBytes, 0),
          durationMs: Math.max(1, Math.round(m.durationMs)),
          manifestSha256: local,
        });
      } catch (e) {
        if (!(e instanceof ApiError) || e.code !== "UPLOAD_INCOMPLETE") throw e;
      }
    };
    await complete();
    for (let poll = 0; poll < (this.deps.maxPolls ?? 720); poll++) {
      const st = await this.deps.api.get<MediaState>(`${this.base(store)}/media/${channel}`);
      if (st.uploadStatus === "complete" && st.manifestSha256 === local) return "complete";
      if (st.uploadStatus === "failed") return "failed";
      if (st.missing.length) {
        for (const i of st.missing) done.delete(i);
        await this.uploadIdx(store, channel, st.missing, done);
        progress();
        await complete();
      }
      await this.sleep(this.deps.pollMs ?? 5_000);
    }
    return "failed";
  }

  /**
   * Record first, then every channel. Deletes the local copy only when every channel is
   * confirmed complete with the same manifest hash.
   */
  async run(store: SessionStore): Promise<"complete" | "failed" | "waiting"> {
    const total = store.meta.channels.reduce((n, c) => n + store.manifest(c).chunks.length, 0);
    const done: Record<string, Set<number>> = {};
    const emit = (state: UploadProgress["state"]) =>
      this.deps.onProgress?.({
        sessionId: store.meta.sessionId,
        uploaded: Object.values(done).reduce((n, s) => n + s.size, 0),
        total,
        state,
      });
    if (!(await this.sendRecord(store))) {
      emit("waiting");
      return "waiting";
    }
    emit("uploading");
    try {
      for (const c of store.meta.channels) {
        done[c] = new Set();
        const r = await this.uploadChannel(store, c, () => emit("uploading"), done[c]);
        if (r === "failed") {
          emit("failed");
          return "failed";
        }
      }
    } catch (e) {
      if (e instanceof ApiError && (e.status === 0 || e.status === 401 || e.status >= 500)) {
        emit("waiting");
        return "waiting";
      }
      emit("failed");
      return "failed";
    }
    await store.removeWithReceipt(this.deps.receiptsDir);
    emit("complete");
    return "complete";
  }
}
