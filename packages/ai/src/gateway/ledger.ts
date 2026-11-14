import {
  insertLlmUsage,
  withWorkspace,
  type Database,
  type LlmUsageInput,
  type WorkspaceContext,
} from "@ii/database";

/**
 * Where the gateway records each model call (spec 02 Req 3). Rows hold counts, cost and IDs,
 * never prompt or response content. Each row is written in its own short transaction, so no
 * database transaction stays open while a model call runs.
 */
export type LedgerEntry = LlmUsageInput;

export interface UsageLedger {
  record(workspace: WorkspaceContext, entry: LedgerEntry): Promise<void>;
}

export class DbUsageLedger implements UsageLedger {
  constructor(private readonly db: Database) {}

  async record(workspace: WorkspaceContext, entry: LedgerEntry): Promise<void> {
    await withWorkspace(this.db, workspace, (s) => insertLlmUsage(s, entry));
  }
}

/** For unit tests: keeps entries in memory. */
export class MemoryUsageLedger implements UsageLedger {
  readonly entries: (LedgerEntry & { workspaceId: string })[] = [];

  async record(workspace: WorkspaceContext, entry: LedgerEntry): Promise<void> {
    this.entries.push({ ...entry, workspaceId: workspace.workspaceId });
  }
}
