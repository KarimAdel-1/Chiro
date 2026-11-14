import {
  deleteGraphThread,
  getCheckpoint,
  listCheckpoints,
  listWrites,
  putCheckpoint,
  putWrites,
  withWorkspace,
  type CheckpointRow,
  type Database,
  type Scope,
  type WorkspaceContext,
  type WriteInput,
} from "@ii/database";
import type { RunnableConfig } from "@langchain/core/runnables";
import {
  BaseCheckpointSaver,
  WRITES_IDX_MAP,
  compareWritesSortKeys,
  copyCheckpoint,
  getCheckpointId,
  writesSortKey,
  type ChannelVersions,
  type Checkpoint,
  type CheckpointListOptions,
  type CheckpointMetadata,
  type CheckpointPendingWrite,
  type CheckpointTuple,
  type PendingWrite,
} from "@langchain/langgraph-checkpoint";

/**
 * LangGraph checkpoint saver on our own tables (spec 02 Req 7.2, ADR-003, ai-sdk.md). Every
 * read and write runs inside withWorkspace(), so RLS applies; the library's own Postgres saver
 * has no workspace column. One saver serves one run: its thread ID must be the run's ID, so a
 * graph can't read or write another run's state even inside the same workspace.
 * Checkpoints hold candidate content: they're stored as the serde's bytes and never logged.
 */
export class RlsCheckpointSaver extends BaseCheckpointSaver {
  constructor(
    private readonly db: Database,
    private readonly workspace: WorkspaceContext,
    private readonly runId: string,
  ) {
    super();
  }

  private scoped<T>(fn: (s: Scope) => Promise<T>): Promise<T> {
    return withWorkspace(this.db, this.workspace, fn);
  }

  private thread(config: RunnableConfig): string {
    const id = config.configurable?.thread_id as unknown;
    if (id !== this.runId) throw new Error("checkpoint thread_id must be the workflow run ID");
    return this.runId;
  }

  private ns(config: RunnableConfig): string {
    const ns = config.configurable?.checkpoint_ns as unknown;
    return typeof ns === "string" ? ns : "";
  }

  private async toTuple(s: Scope, row: CheckpointRow): Promise<CheckpointTuple> {
    const writes = await listWrites(s, {
      threadId: row.threadId,
      checkpointNs: row.checkpointNs,
      checkpointId: row.checkpointId,
    });
    // Pending writes in the order live execution applies them (writesSortKey contract).
    const ordered = [...writes].sort((a, b) =>
      compareWritesSortKeys(
        writesSortKey(a.taskPath, a.taskId, a.idx),
        writesSortKey(b.taskPath, b.taskId, b.idx),
      ),
    );
    const pendingWrites: CheckpointPendingWrite[] = await Promise.all(
      ordered.map(async (w): Promise<CheckpointPendingWrite> => [
        w.taskId,
        w.channel,
        await this.serde.loadsTyped(w.valueType, new Uint8Array(w.value)),
      ]),
    );
    const config = {
      configurable: {
        thread_id: row.threadId,
        checkpoint_ns: row.checkpointNs,
        checkpoint_id: row.checkpointId,
      },
    };
    return {
      config,
      checkpoint: (await this.serde.loadsTyped(
        row.checkpointType,
        new Uint8Array(row.checkpoint),
      )) as Checkpoint,
      metadata: (await this.serde.loadsTyped(
        row.metadataType,
        new Uint8Array(row.metadata),
      )) as CheckpointMetadata,
      pendingWrites,
      ...(row.parentCheckpointId
        ? {
            parentConfig: {
              configurable: {
                thread_id: row.threadId,
                checkpoint_ns: row.checkpointNs,
                checkpoint_id: row.parentCheckpointId,
              },
            },
          }
        : {}),
    };
  }

  async getTuple(config: RunnableConfig): Promise<CheckpointTuple | undefined> {
    const threadId = this.thread(config);
    const checkpointId = getCheckpointId(config) || undefined;
    return this.scoped(async (s) => {
      const row = await getCheckpoint(s, { threadId, checkpointNs: this.ns(config), checkpointId });
      return row ? this.toTuple(s, row) : undefined;
    });
  }

  async *list(
    config: RunnableConfig,
    options: CheckpointListOptions = {},
  ): AsyncGenerator<CheckpointTuple> {
    const ns = config.configurable?.checkpoint_ns as unknown;
    const only = getCheckpointId(config) || undefined;
    const before = options.before?.configurable?.checkpoint_id as string | undefined;
    const tuples = await this.scoped(async (s) => {
      const rows = await listCheckpoints(s, {
        threadId: this.runId,
        checkpointNs: typeof ns === "string" ? ns : undefined,
        before,
        // A metadata filter is applied after decoding, so the limit can only be applied then.
        limit: options.filter ? undefined : only ? undefined : options.limit,
      });
      const out: CheckpointTuple[] = [];
      for (const row of rows) {
        if (only && row.checkpointId !== only) continue;
        const t = await this.toTuple(s, row);
        if (
          options.filter &&
          !Object.entries(options.filter).every(
            ([k, v]) => (t.metadata as Record<string, unknown> | undefined)?.[k] === v,
          )
        ) {
          continue;
        }
        out.push(t);
        if (options.limit !== undefined && out.length >= options.limit) break;
      }
      return out;
    });
    yield* tuples;
  }

  async put(
    config: RunnableConfig,
    checkpoint: Checkpoint,
    metadata: CheckpointMetadata,
    newVersions: ChannelVersions,
  ): Promise<RunnableConfig> {
    void newVersions; // Whole checkpoints are stored; per-channel versions aren't needed.
    const threadId = this.thread(config);
    const checkpointNs = this.ns(config);
    const [[cpType, cpBytes], [mdType, mdBytes]] = await Promise.all([
      this.serde.dumpsTyped(copyCheckpoint(checkpoint)),
      this.serde.dumpsTyped(metadata),
    ]);
    const parent = config.configurable?.checkpoint_id as unknown;
    await this.scoped((s) =>
      putCheckpoint(s, {
        threadId,
        checkpointNs,
        checkpointId: checkpoint.id,
        parentCheckpointId: typeof parent === "string" && parent ? parent : null,
        checkpointType: cpType,
        checkpoint: Buffer.from(cpBytes),
        metadataType: mdType,
        metadata: Buffer.from(mdBytes),
      }),
    );
    return {
      configurable: {
        thread_id: threadId,
        checkpoint_ns: checkpointNs,
        checkpoint_id: checkpoint.id,
      },
    };
  }

  async putWrites(
    config: RunnableConfig,
    writes: PendingWrite[],
    taskId: string,
    taskPath = "",
  ): Promise<void> {
    const threadId = this.thread(config);
    const checkpointId = config.configurable?.checkpoint_id as unknown;
    if (typeof checkpointId !== "string" || !checkpointId)
      throw new Error("putWrites needs a checkpoint_id");
    const checkpointNs = this.ns(config);
    const rows = await Promise.all(
      writes.map(async ([channel, value], i): Promise<WriteInput> => {
        const [valueType, bytes] = await this.serde.dumpsTyped(value);
        return {
          threadId,
          checkpointNs,
          checkpointId,
          taskId,
          // Special channels (errors, interrupts…) have fixed negative indexes and replace earlier
          // writes; regular writes keep the first value written (LangGraph's saver contract).
          idx: WRITES_IDX_MAP[channel] ?? i,
          channel,
          valueType,
          value: Buffer.from(bytes),
          taskPath,
        };
      }),
    );
    await this.scoped(async (s) => {
      await putWrites(
        s,
        rows.filter((r) => r.idx < 0),
        "replace",
      );
      await putWrites(
        s,
        rows.filter((r) => r.idx >= 0),
        "keep-first",
      );
    });
  }

  async deleteThread(threadId: string): Promise<void> {
    if (threadId !== this.runId)
      throw new Error("checkpoint thread_id must be the workflow run ID");
    await this.scoped((s) => deleteGraphThread(s, threadId));
  }
}
