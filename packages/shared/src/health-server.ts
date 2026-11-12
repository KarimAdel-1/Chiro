import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

/**
 * Health endpoints for the worker and realtime apps: `GET /health` (process is up) and
 * `GET /ready` (dependencies reachable). Responses contain check names and pass/fail only,
 * never error text, hostnames or connection strings (Req 11.3).
 * Imported from "@ii/shared/health-server" so browser bundles never pull in node:http.
 */
export type HealthChecks = Record<string, () => Promise<boolean>>;
export type HealthServer = { port: number; close: () => Promise<void> };

/** A request listener serving /health and /ready; anything else is 404, non-GET is 405. */
export function healthRequestHandler(checks: HealthChecks) {
  return (req: IncomingMessage, res: ServerResponse): void => {
    const send = (status: number, body: unknown) => {
      res.writeHead(status, { "content-type": "application/json", "cache-control": "no-store" });
      res.end(JSON.stringify(body));
    };

    if (req.method !== "GET") return send(405, { status: "method_not_allowed" });
    const path = (req.url ?? "").split("?")[0];
    if (path === "/health") return send(200, { status: "ok" });
    if (path === "/ready") {
      void (async () => {
        const results: Record<string, boolean> = {};
        for (const [name, check] of Object.entries(checks)) {
          try {
            results[name] = await check();
          } catch {
            results[name] = false;
          }
        }
        const ready = Object.values(results).every(Boolean);
        send(ready ? 200 : 503, { status: ready ? "ready" : "not_ready", checks: results });
      })();
      return;
    }
    send(404, { status: "not_found" });
  };
}

/** Standalone health server (used by the worker; realtime mounts the handler on its own server). */
export async function startHealthServer(options: {
  port: number;
  host?: string;
  checks: HealthChecks;
}): Promise<HealthServer> {
  const server: Server = createServer(healthRequestHandler(options.checks));

  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(options.port, options.host ?? "0.0.0.0", resolve);
  });

  return {
    port: (server.address() as AddressInfo).port,
    close: () =>
      new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      }),
  };
}
