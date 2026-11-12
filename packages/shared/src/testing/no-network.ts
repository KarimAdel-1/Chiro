import net from "node:net";

/**
 * Vitest setup file (spec 01, task 11.2): tests may talk to loopback only (embedded PostgreSQL,
 * local SeaweedFS, in-process servers, CI service containers mapped to localhost). Any other
 * outbound connection, such as a paid AI provider or an email API, throws, so a test can never
 * reach the network by accident. Covers fetch (undici) and every client built on node:net.
 */
const LOOPBACK = new Set(["localhost", "127.0.0.1", "::1", "0.0.0.0", "::"]);

function hostOf(args: unknown[]): string | undefined {
  const [first] = args;
  if (Array.isArray(first)) return hostOf(first);
  if (first && typeof first === "object") {
    const o = first as { host?: string; path?: string };
    if (o.path) return "localhost"; // Unix socket / named pipe
    return o.host ?? "localhost";
  }
  if (typeof first === "number") return typeof args[1] === "string" ? args[1] : "localhost";
  if (typeof first === "string") return "localhost"; // path
  return undefined;
}

export class NetworkBlockedError extends Error {
  constructor(host: string) {
    super(`Tests must not reach the network (blocked connection to ${host}).`);
    this.name = "NetworkBlockedError";
  }
}

export function isLoopback(host: string): boolean {
  const h = host.replace(/^\[|\]$/g, "").toLowerCase();
  return LOOPBACK.has(h) || h.startsWith("127.") || h.endsWith(".localhost");
}

const original = net.Socket.prototype.connect;
// `any` here mirrors the many overloads of Socket#connect; we only inspect the host.
// eslint-disable-next-line @typescript-eslint/no-explicit-any
net.Socket.prototype.connect = function (this: net.Socket, ...args: any[]) {
  const host = hostOf(args);
  if (host !== undefined && !isLoopback(host)) throw new NetworkBlockedError(host);
  return original.apply(this, args as Parameters<typeof original>);
} as typeof original;
