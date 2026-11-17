import { listSessionStatusSince, withWorkspace, type Database } from "@ii/database";
import type { ServerMessage } from "@ii/validation";

type Socket = { send(data: string): void; readyState: number };

/**
 * Dashboard sockets (spec 06 Req 26.3): status only, never transcript or suggestion text. Every
 * few seconds each subscribed workspace is polled for sessions whose status changed, whoever
 * changed it (the web app's end route, the worker's finalize job, this service).
 */
export class DashboardFeed {
  private readonly subs = new Map<string, { sockets: Set<Socket>; since: Date }>();
  private timer: ReturnType<typeof setInterval> | null = null;

  constructor(
    private readonly db: Database,
    private readonly everyMs = 3_000,
  ) {}

  subscribe(workspaceId: string, socket: Socket) {
    const sub = this.subs.get(workspaceId) ?? { sockets: new Set<Socket>(), since: new Date() };
    sub.sockets.add(socket);
    this.subs.set(workspaceId, sub);
  }

  unsubscribe(socket: Socket) {
    for (const [ws, sub] of this.subs) {
      sub.sockets.delete(socket);
      if (sub.sockets.size === 0) this.subs.delete(ws);
    }
  }

  start() {
    this.timer = setInterval(() => void this.tick().catch(() => {}), this.everyMs);
    this.timer.unref?.();
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
  }

  async tick(): Promise<void> {
    for (const [workspaceId, sub] of this.subs) {
      const rows = await withWorkspace(this.db, { workspaceId, userId: null }, (s) =>
        listSessionStatusSince(s, sub.since),
      );
      if (!rows.length) continue;
      sub.since = rows.reduce((m, r) => (r.updatedAt > m ? r.updatedAt : m), sub.since);
      for (const r of rows) {
        const msg: ServerMessage = {
          type: "session.status",
          sessionId: r.id,
          ...(r.interviewId ? { interviewId: r.interviewId } : {}),
          status: r.status,
          ...(r.failureCode ? { failureCode: r.failureCode } : {}),
        };
        for (const s of sub.sockets) if (s.readyState === 1) s.send(JSON.stringify(msg));
      }
    }
  }
}
