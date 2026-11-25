import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { createDatabase, type Database } from "@ii/database";
import type { AiRuntime } from "@ii/ai";
import { healthRequestHandler } from "@ii/shared/health-server";
import type { Logger } from "pino";
import { WebSocketServer, type WebSocket } from "ws";
import { authorizeDashboard, authorizeJoin } from "./live/access";
import { LiveHub, type LiveSession } from "./live/hub";
import { DashboardFeed } from "./live/dashboard";
import {
  ClientMessage,
  CLOSE_INVALID_MESSAGE,
  CLOSE_JOIN_REFUSED,
  CLOSE_TRY_AGAIN,
  CLOSE_UNAUTHENTICATED,
  MAX_MESSAGE_BYTES,
  MAX_MESSAGES_PER_SECOND,
  type ServerMessage,
} from "./protocol";
import type { SessionIdentity, SessionVerifier } from "./session-verifier";

export type RunningRealtime = { port: number; stop: () => Promise<void>; hub: LiveHub };

function send(ws: WebSocket, message: ServerMessage): void {
  if (ws.readyState === ws.OPEN) ws.send(JSON.stringify(message));
}

function rejectUpgrade(socket: Duplex, status: 403 | 400): void {
  socket.write(`HTTP/1.1 ${status} ${status === 403 ? "Forbidden" : "Bad Request"}\r\n\r\n`);
  socket.destroy();
}

export type LiveOptions = {
  ai: AiRuntime | null;
  aiMode: "off" | "fake" | "live";
  speechReady: boolean;
  turnGapMs: number;
  fallbackMs: number;
  sessionBudgetUsd: number;
  serviceTier: "priority" | "default";
  practiceLimitMs?: number;
  practiceWarningMs?: number;
  /** Identity re-check interval (Req 13.8). Default 60 s. */
  recheckMs?: number;
};

/**
 * The realtime service: one HTTP server serving /health and /ready plus the one `/ws` endpoint.
 * Deny by default: a socket is accepted for messaging only after its session is verified;
 * otherwise it is closed with 4401. Browser origins must match APP_URL (cross-site WebSocket
 * hijacking guard); the desktop app sends no Origin. Spec 06 adds `session.join` (live and
 * practice sessions) and `dashboard.subscribe` (status only).
 */
export async function startRealtime(options: {
  port: number;
  appUrl: string;
  databaseUrl: string;
  verifier: SessionVerifier;
  logger: Logger;
  live?: LiveOptions;
  /** Tests pass their own database (with its pool). */
  database?: { db: Database; pool: { query(q: string): Promise<unknown> }; close(): Promise<void> };
}): Promise<RunningRealtime> {
  const { logger, verifier } = options;
  const allowedOrigin = new URL(options.appUrl).origin;
  const database = options.database ?? createDatabase(options.databaseUrl, { max: 6 });
  const live: LiveOptions = options.live ?? {
    ai: null,
    aiMode: "off",
    speechReady: false,
    turnGapMs: 900,
    fallbackMs: 2_500,
    sessionBudgetUsd: 1.5,
    serviceTier: "priority",
  };
  const hub = new LiveHub({ db: database.db, logger, ...live });
  const dashboards = new DashboardFeed(database.db);

  const http = createServer(
    healthRequestHandler({
      database: async () => {
        await database.pool.query("select 1");
        return true;
      },
    }),
  );

  const wss = new WebSocketServer({ noServer: true, maxPayload: MAX_MESSAGE_BYTES });

  http.on("upgrade", (req: IncomingMessage, socket: Duplex, head: Buffer) => {
    if (new URL(req.url ?? "/", "http://placeholder").pathname !== "/ws") {
      return rejectUpgrade(socket, 400);
    }
    const origin = req.headers.origin;
    if (origin !== undefined && origin !== allowedOrigin) return rejectUpgrade(socket, 403);
    const headers = { cookie: req.headers.cookie, authorization: req.headers.authorization };

    // Verify BEFORE completing the handshake, so the client's `open` only fires once message
    // handlers are attached. Unauthenticated sockets are upgraded and then closed, because a
    // WebSocket close code (4401) can only be delivered on an open connection.
    void verifier
      .verify(headers)
      .catch((): SessionIdentity | null => null)
      .then((identity) => {
        if (socket.destroyed) return;
        wss.handleUpgrade(req, socket, head, (ws) => {
          if (!identity) {
            logger.info({ event: "ws_rejected" }, "unauthenticated socket closed");
            ws.close(CLOSE_UNAUTHENTICATED, "unauthenticated");
            return;
          }
          attach(ws, identity, headers);
        });
      });
  });

  function attach(
    ws: WebSocket,
    identity: SessionIdentity,
    headers: { cookie?: string; authorization?: string },
  ): void {
    logger.info({ event: "ws_open", userId: identity.userId }, "socket authenticated");
    let joined: LiveSession | null = null;
    let joining = false;
    let window = { start: Date.now(), count: 0 };
    // Messages are handled one at a time per socket, in order.
    let queue: Promise<void> = Promise.resolve();

    // Every tick: a WebSocket ping (a socket that didn't answer the last one is dead and is
    // dropped, so its session can be cleaned up), and the identity re-check. A signed-out or
    // revoked session closes at once; a web app that can't answer is tolerated for two ticks
    // and then the socket closes with "try again later", so the client reconnects. A live,
    // verified socket counts as client contact, so a long silent stretch isn't "abandoned".
    let alive = true;
    let unavailable = 0;
    ws.on("pong", () => (alive = true));
    const recheck = setInterval(() => {
      if (!alive) return ws.terminate();
      alive = false;
      ws.ping();
      void verifier.verify(headers).then(
        (id) => {
          unavailable = 0;
          if (!id || id.userId !== identity.userId)
            return ws.close(CLOSE_UNAUTHENTICATED, "session ended");
          joined?.touch();
        },
        () => {
          if (++unavailable >= 3) ws.close(CLOSE_TRY_AGAIN, "session check unavailable");
        },
      );
    }, live.recheckMs ?? 60_000);
    recheck.unref?.();

    ws.on("message", (data, isBinary) => {
      if (isBinary) return ws.close(CLOSE_INVALID_MESSAGE, "text frames only");
      const now = Date.now();
      if (now - window.start >= 1_000) window = { start: now, count: 0 };
      if (++window.count > MAX_MESSAGES_PER_SECOND)
        return send(ws, { type: "error", code: "RATE_LIMITED" });
      let parsed;
      try {
        parsed = ClientMessage.safeParse(JSON.parse(data.toString()));
      } catch {
        parsed = { success: false as const };
      }
      if (!parsed.success) return send(ws, { type: "error", code: "INVALID_MESSAGE" });
      const msg = parsed.data;
      // Message bodies are never logged: only the type.
      if (msg.type === "ping") {
        return send(ws, { type: "pong", ...(msg.id !== undefined ? { id: msg.id } : {}) });
      }
      queue = queue.then(async () => {
        try {
          if (msg.type === "session.join") {
            if (joined || joining) return;
            joining = true;
            const grant = await authorizeJoin(
              database.db,
              identity.userId,
              msg.workspaceId,
              msg.sessionId,
            );
            if (!grant) return ws.close(CLOSE_JOIN_REFUSED, "join refused");
            joined = await hub.attach(
              grant.session,
              identity.userId,
              grant.role,
              ws,
              msg.lastServerSeq,
            );
            logger.info(
              { event: "ws_join", sessionId: grant.session.id },
              "socket joined a session",
            );
            return;
          }
          if (msg.type === "dashboard.subscribe") {
            const role = await authorizeDashboard(database.db, identity.userId, msg.workspaceId);
            if (!role) return ws.close(CLOSE_JOIN_REFUSED, "join refused");
            dashboards.subscribe(msg.workspaceId, ws);
            return;
          }
          if (!joined) return send(ws, { type: "error", code: "NOT_JOINED" });
          await joined.handle(msg);
        } catch (err) {
          logger.warn(
            { event: "ws_message_failed", type: msg.type, err: (err as Error)?.name },
            "message failed",
          );
        }
      });
    });
    ws.on("close", () => {
      clearInterval(recheck);
      dashboards.unsubscribe(ws);
      if (joined) hub.detach(joined, ws);
      logger.info({ event: "ws_close", userId: identity.userId }, "socket closed");
    });
    ws.on("error", () => ws.terminate());
  }

  const sweep = setInterval(() => void hub.sweep().catch(() => {}), 30_000);
  sweep.unref?.();
  dashboards.start();

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(options.port, "0.0.0.0", resolve);
  });
  const port = (http.address() as AddressInfo).port;
  logger.info({ port, ai: live.aiMode }, "realtime started");

  return {
    port,
    hub,
    stop: async () => {
      clearInterval(sweep);
      dashboards.stop();
      await hub.stop();
      for (const client of wss.clients) client.close(1001, "server shutting down");
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => {
        http.close(() => resolve());
        http.closeAllConnections();
      });
      if (!options.database) await database.close();
      logger.info("realtime stopped");
    },
  };
}
