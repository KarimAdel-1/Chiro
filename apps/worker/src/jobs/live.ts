import {
  deleteSessions,
  deleteWorkflowRun,
  getSession,
  listExpiredPracticeSessions,
  listWorkspaceIds,
  purgeExpiredTerms,
  recordAudit,
  withWorkspace,
  type Database,
} from "@ii/database";
import type { Logger } from "pino";

/**
 * Spec 06 scheduled sweeps. Each visits every workspace (IDs from `app.list_workspace_ids()`)
 * and works inside withWorkspace(), so RLS scopes every row. Idempotent: a second run finds
 * nothing to do. Logs and audit rows hold counts only.
 */

/** `practice.purge` (Req 33.3): delete practice sessions past their expiry, with their runs. */
export async function processPracticePurge(deps: {
  db: Database;
  logger: Logger;
}): Promise<{ deleted: number }> {
  let deleted = 0;
  for (const workspaceId of await listWorkspaceIds(deps.db)) {
    const n = await withWorkspace(deps.db, { workspaceId, userId: null }, async (s) => {
      const ids = await listExpiredPracticeSessions(s);
      if (!ids.length) return 0;
      for (const id of ids) {
        const session = await getSession(s, id);
        // The live run normally ended with the session; delete one left behind (and its checkpoints).
        if (session?.copilotRunId) await deleteWorkflowRun(s, session.copilotRunId);
      }
      const count = await deleteSessions(s, ids);
      await recordAudit(s, {
        action: "practice.purged",
        resourceType: "workspace",
        resourceId: workspaceId,
        metadata: { sessions: count },
      });
      return count;
    });
    deleted += n;
  }
  deps.logger.info({ job: "practice.purge", deleted }, "practice purge done");
  return { deleted };
}

/** `term_cache.purge` (Req 22): delete expired term explanations. */
export async function processTermCachePurge(deps: {
  db: Database;
  logger: Logger;
}): Promise<{ deleted: number }> {
  let deleted = 0;
  for (const workspaceId of await listWorkspaceIds(deps.db)) {
    deleted += await withWorkspace(deps.db, { workspaceId, userId: null }, (s) =>
      purgeExpiredTerms(s),
    );
  }
  deps.logger.info({ job: "term_cache.purge", deleted }, "term cache purge done");
  return { deleted };
}
