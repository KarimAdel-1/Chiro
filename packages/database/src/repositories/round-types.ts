import { and, asc, eq, isNull } from "drizzle-orm";
import { DEFAULT_ROUND_TYPES } from "@ii/shared";
import type { Scope } from "../context";
import { interviewRoundTypes, type InterviewRoundType } from "../schema";

const w = (scope: Scope) => eq(interviewRoundTypes.workspaceId, scope.ctx.workspaceId);

/** Insert the default round types (new workspaces and the seed; spec 05 D1). Idempotent per key. */
export async function insertDefaultRoundTypes(scope: Scope): Promise<void> {
  await scope.tx
    .insert(interviewRoundTypes)
    .values(
      DEFAULT_ROUND_TYPES.map((r, position) => ({
        workspaceId: scope.ctx.workspaceId,
        key: r.key,
        label: r.label,
        defaultDurationMin: r.defaultDurationMin,
        position,
      })),
    )
    .onConflictDoNothing({ target: [interviewRoundTypes.workspaceId, interviewRoundTypes.key] });
}

/** Active (non-archived) round types in display order. */
export async function listRoundTypes(scope: Scope): Promise<InterviewRoundType[]> {
  return scope.tx
    .select()
    .from(interviewRoundTypes)
    .where(and(w(scope), isNull(interviewRoundTypes.archivedAt)))
    .orderBy(asc(interviewRoundTypes.position), asc(interviewRoundTypes.id));
}

/** One active round type by key, or null (scheduling checks it before inserting). */
export async function getRoundType(scope: Scope, key: string): Promise<InterviewRoundType | null> {
  const [row] = await scope.tx
    .select()
    .from(interviewRoundTypes)
    .where(and(w(scope), eq(interviewRoundTypes.key, key), isNull(interviewRoundTypes.archivedAt)));
  return row ?? null;
}
