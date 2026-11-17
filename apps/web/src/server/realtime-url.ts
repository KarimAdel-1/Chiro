import "server-only";
import { getEnv } from "./env";

/**
 * Where browsers open the realtime socket (spec 06): `REALTIME_PUBLIC_URL` when set; locally the
 * realtime service on port 4200; in production `/ws` on the app's own host (the tunnel routes it,
 * task 16.1), so cookies and the Origin check work unchanged.
 */
export function realtimeUrl(): string {
  const env = getEnv();
  if (env.REALTIME_PUBLIC_URL) return env.REALTIME_PUBLIC_URL;
  const app = new URL(env.APP_URL);
  if (app.hostname === "localhost" || app.hostname === "127.0.0.1")
    return `ws://${app.hostname}:4200/ws`;
  return `${app.protocol === "https:" ? "wss" : "ws"}://${app.host}/ws`;
}
