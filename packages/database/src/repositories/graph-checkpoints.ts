import { and, desc, eq, lt, sql } from "drizzle-orm";
import type { Scope } from "../context";
import { graphCheckpoints, graphWrites } from "../schema";

/**
 * Storage for `RlsCheckpointSaver` (spec 02 Req 7.2, ai-sdk.md). Rows hold the saver's serde
 * output (type + bytes) and contain candidate content: never log them. `thread_id` is the
 * workflow run ID, so deleting the run deletes its checkpoints and writes.
 * LangGraph checkpoint IDs are time-ordered (uuid6), so "latest" is the highest ID.
 */

export type CheckpointRow = typeof graphCheckpoints.$inferSelect;
export type WriteRow = typeof graphWrites.$inferSelect;

export type CheckpointInput = Omit<CheckpointRow, "workspaceId" | "createdAt">;
export type WriteInput = Omit<WriteRow, "workspaceId" | "createdAt">;

const cpIn = (scope: Scope) => eq(graphCheckpoints.workspaceId, scope.ctx.workspaceId);
const wrIn = (scope: Scope) => eq(graphWrites.workspaceId, scope.ctx.workspaceId);
const excluded = (column: string) => sql.raw(`excluded."${column}"`);

/** One checkpoint by ID, or the thread's latest in the namespace when no ID is given. */
export async function getCheckpoint(
  scope: Scope,
  q: { threadId: string; checkpointNs: string; checkpointId?: string },
): Promise<CheckpointRow | null> {
  const [row] = await scope.tx
    .select()
    .from(graphCheckpoints)
    .where(
      and(
        cpIn(scope),
        eq(graphCheckpoints.threadId, q.threadId),
        eq(graphCheckpoints.checkpointNs, q.checkpointNs),
        q.checkpointId ? eq(graphCheckpoints.checkpointId, q.checkpointId) : undefined,
      ),
    )
    .orderBy(desc(graphCheckpoints.checkpointId))
    .limit(1);
  return row ?? null;
}

/** Newest first; `before` is exclusive. */
export async function listCheckpoints(
  scope: Scope,
  q: { threadId?: string; checkpointNs?: string; before?: string; limit?: number },
): Promise<CheckpointRow[]> {
  const query = scope.tx
    .select()
    .from(graphCheckpoints)
    .where(
      and(
        cpIn(scope),
        q.threadId ? eq(graphCheckpoints.threadId, q.threadId) : undefined,
        q.checkpointNs !== undefined
          ? eq(graphCheckpoints.checkpointNs, q.checkpointNs)
          : undefined,
        q.before ? lt(graphCheckpoints.checkpointId, q.before) : undefined,
      ),
    )
    .orderBy(desc(graphCheckpoints.checkpointId));
  return q.limit ? query.limit(q.limit) : query;
}

/** Insert or replace a checkpoint (LangGraph `put`). */
export async function putCheckpoint(scope: Scope, input: CheckpointInput): Promise<void> {
  await scope.tx
    .insert(graphCheckpoints)
    .values({ workspaceId: scope.ctx.workspaceId, ...input })
    .onConflictDoUpdate({
      target: [
        graphCheckpoints.workspaceId,
        graphCheckpoints.threadId,
        graphCheckpoints.checkpointNs,
        graphCheckpoints.checkpointId,
      ],
      set: {
        parentCheckpointId: input.parentCheckpointId,
        checkpointType: input.checkpointType,
        checkpoint: input.checkpoint,
        metadataType: input.metadataType,
        metadata: input.metadata,
      },
    });
}

export async function listWrites(
  scope: Scope,
  q: { threadId: string; checkpointNs: string; checkpointId: string },
): Promise<WriteRow[]> {
  return scope.tx
    .select()
    .from(graphWrites)
    .where(
      and(
        wrIn(scope),
        eq(graphWrites.threadId, q.threadId),
        eq(graphWrites.checkpointNs, q.checkpointNs),
        eq(graphWrites.checkpointId, q.checkpointId),
      ),
    )
    .orderBy(graphWrites.taskId, graphWrites.idx);
}

/**
 * Store pending writes (LangGraph `putWrites`). `replace` overwrites rows with the same key
 * (LangGraph's special channels such as errors and interrupts); `keep-first` ignores repeats.
 */
export async function putWrites(
  scope: Scope,
  rows: WriteInput[],
  mode: "replace" | "keep-first",
): Promise<void> {
  if (rows.length === 0) return;
  const insert = scope.tx
    .insert(graphWrites)
    .values(rows.map((r) => ({ workspaceId: scope.ctx.workspaceId, ...r })));
  const target = [
    graphWrites.workspaceId,
    graphWrites.threadId,
    graphWrites.checkpointNs,
    graphWrites.checkpointId,
    graphWrites.taskId,
    graphWrites.idx,
  ];
  if (mode === "replace") {
    await insert.onConflictDoUpdate({
      target,
      set: {
        channel: excluded("channel"),
        valueType: excluded("value_type"),
        value: excluded("value"),
        taskPath: excluded("task_path"),
      },
    });
  } else {
    await insert.onConflictDoNothing({ target });
  }
}

/** LangGraph `deleteThread`: every checkpoint and write of the thread. */
export async function deleteGraphThread(scope: Scope, threadId: string): Promise<void> {
  await scope.tx.delete(graphWrites).where(and(wrIn(scope), eq(graphWrites.threadId, threadId)));
  await scope.tx
    .delete(graphCheckpoints)
    .where(and(cpIn(scope), eq(graphCheckpoints.threadId, threadId)));
}
