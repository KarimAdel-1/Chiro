import {
  CLOSE_JOIN_REFUSED,
  CLOSE_REPLACED,
  CLOSE_UNAUTHENTICATED,
  ServerMessage,
  type ClientMessage,
} from "@ii/validation/realtime";
import WebSocket from "ws";

/**
 * The desktop app's realtime socket for one session (spec 06 design "Realtime protocol"). Main
 * joins with the desktop token in the Authorization header (no Origin, so the browser origin
 * check doesn't apply), resends final segments until the server acknowledges them, rejoins
 * after a drop with the last server sequence it saw, and reports lost access (4401) and refused
 * joins (4403) without retrying.
 */

type Final = Extract<ClientMessage, { type: "segment.final" }>;

export type RealtimeEvents = {
  onMessage(m: ServerMessage): void;
  onState(state: "connected" | "offline" | "access_lost" | "refused"): void;
};

export class RealtimeClient {
  private ws: WebSocket | null = null;
  private lastServerSeq = 0;
  private unacked = new Map<number, Final>();
  private retry = 0;
  private timer: NodeJS.Timeout | null = null;
  private stopped = false;
  private joined = false;

  constructor(
    private readonly opts: {
      url: string;
      workspaceId: string;
      sessionId: string;
      getToken: () => Promise<string | null>;
      userAgent: string;
      events: RealtimeEvents;
    },
  ) {}

  async connect(): Promise<void> {
    if (this.stopped) return;
    const token = await this.opts.getToken();
    if (!token) return this.opts.events.onState("access_lost");
    const ws = new WebSocket(this.opts.url, {
      headers: { authorization: `Bearer ${token}`, "user-agent": this.opts.userAgent },
    });
    this.ws = ws;
    ws.on("open", () => {
      ws.send(
        JSON.stringify({
          type: "session.join",
          workspaceId: this.opts.workspaceId,
          sessionId: this.opts.sessionId,
          lastServerSeq: this.lastServerSeq,
        }),
      );
    });
    ws.on("message", (raw) => {
      let parsed: unknown;
      try {
        parsed = JSON.parse(String(raw));
      } catch {
        return;
      }
      const m = ServerMessage.safeParse(parsed);
      if (!m.success) return;
      const msg = m.data;
      if ("serverSeq" in msg && typeof msg.serverSeq === "number")
        this.lastServerSeq = Math.max(this.lastServerSeq, msg.serverSeq);
      if (msg.type === "session.joined") {
        this.joined = true;
        this.retry = 0;
        this.opts.events.onState("connected");
        for (const f of this.unacked.values()) ws.send(JSON.stringify(f));
      }
      if (msg.type === "segment.ack") this.unacked.delete(msg.seq);
      this.opts.events.onMessage(msg);
    });
    ws.on("close", (code) => {
      this.joined = false;
      if (this.ws !== ws || this.stopped) return;
      if (code === CLOSE_UNAUTHENTICATED) return this.opts.events.onState("access_lost");
      // Refused join, or this session was opened on another device (4409): don't fight it.
      if (code === CLOSE_JOIN_REFUSED || code === CLOSE_REPLACED)
        return this.opts.events.onState("refused");
      this.opts.events.onState("offline");
      const ms = Math.min(15_000, 500 * 2 ** this.retry++);
      this.timer = setTimeout(() => void this.connect(), ms);
    });
    ws.on("error", () => undefined);
  }

  /** Final segments are kept until acknowledged and resent after a reconnect. */
  sendSegment(f: Final) {
    this.unacked.set(f.seq, f);
    if (this.joined) this.ws?.send(JSON.stringify(f));
  }

  send(m: ClientMessage) {
    if (this.joined) this.ws?.send(JSON.stringify(m));
  }

  get pendingSegments(): number {
    return this.unacked.size;
  }

  close() {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    this.ws?.close(1000, "ended");
    this.ws = null;
  }
}
