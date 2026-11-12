import { createServer, type IncomingMessage } from "node:http";
import type { AddressInfo } from "node:net";
import type { Duplex } from "node:stream";
import { createDatabase } from "@ii/database";
import { healthRequestHandler } from "@ii/shared/health-server";
import type { Logger } from "pino";
import { WebSocketServer, type WebSocket } from "ws";
import {
  ClientMessage,
  CLOSE_INVALID_MESSAGE,
  CLOSE_UNAUTHENTICATED,
  MAX_MESSAGE_BYTES,
  type ServerMessage,
} from "./protocol";
import type { SessionIdentity, SessionVerifier } from "./session-verifier";

export type RunningRealtime = { port: number; stop: () => Promise<void> };

function send(ws: WebSocket, message: ServerMessage): void {
  ws.send(JSON.stringify(message));
}

function rejectUpgrade(socket: Duplex, status: 403 | 400): void {
  socket.write(`HTTP/1.1 ${status} ${status === 403 ? "Forbidden" : "Bad Request"}\r\n\r\n`);
  socket.destroy();
}

/**
 * The realtime service: one HTTP server serving /health and /ready plus a WebSocket endpoint.
 * Deny by default: a socket is accepted for messaging only after its session is verified;
 * otherwise it is closed with 4401. Browser origins must match APP_URL (cross-site WebSocket
 * hijacking guard); non-browser clients such as the desktop app send no Origin.
 */
export async function startRealtime(options: {
  port: number;
  appUrl: string;
  databaseUrl: string;
  verifier: SessionVerifier;
  logger: Logger;
}): Promise<RunningRealtime> {
  const { logger, verifier } = options;
  const allowedOrigin = new URL(options.appUrl).origin;
  const database = createDatabase(options.databaseUrl, { max: 2 });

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

    // Verify BEFORE completing the handshake, so the client's `open` only fires once message
    // handlers are attached (otherwise a message sent on `open` could arrive unhandled).
    // Unauthenticated sockets are upgraded and then closed, because a WebSocket close code
    // (4401) can only be delivered on an open connection.
    void verifier
      .verify({ cookie: req.headers.cookie, authorization: req.headers.authorization })
      .catch((): SessionIdentity | null => null)
      .then((identity) => {
        if (socket.destroyed) return;
        wss.handleUpgrade(req, socket, head, (ws) => {
          if (!identity) {
            logger.info({ event: "ws_rejected" }, "unauthenticated socket closed");
            ws.close(CLOSE_UNAUTHENTICATED, "unauthenticated");
            return;
          }
          attach(ws, identity);
        });
      });
  });

  function attach(ws: WebSocket, identity: SessionIdentity): void {
    logger.info({ event: "ws_open", userId: identity.userId }, "socket authenticated");
    ws.on("message", (data, isBinary) => {
      if (isBinary) return ws.close(CLOSE_INVALID_MESSAGE, "text frames only");
      let parsed;
      try {
        parsed = ClientMessage.safeParse(JSON.parse(data.toString()));
      } catch {
        parsed = { success: false as const };
      }
      if (!parsed.success) {
        send(ws, { type: "error", code: "INVALID_MESSAGE" });
        return;
      }
      // Message bodies are never logged: only the type.
      if (parsed.data.type === "ping") {
        send(ws, {
          type: "pong",
          ...(parsed.data.id !== undefined ? { id: parsed.data.id } : {}),
        });
      }
    });
    ws.on("close", () =>
      logger.info({ event: "ws_close", userId: identity.userId }, "socket closed"),
    );
    ws.on("error", () => ws.terminate());
  }

  await new Promise<void>((resolve, reject) => {
    http.once("error", reject);
    http.listen(options.port, "0.0.0.0", resolve);
  });
  const port = (http.address() as AddressInfo).port;
  logger.info({ port }, "realtime started");

  return {
    port,
    stop: async () => {
      for (const client of wss.clients) client.close(1001, "server shutting down");
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => {
        http.close(() => resolve());
        http.closeAllConnections();
      });
      await database.close();
      logger.info("realtime stopped");
    },
  };
}
