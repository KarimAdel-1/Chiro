/**
 * Workspace-scoped object keys (Req 10). Every key starts with `workspaces/<workspaceId>/`,
 * and the signing helpers refuse any key outside the caller's workspace prefix.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// One path segment: letters, digits, dot, dash, underscore. No slashes, no empty, no "." or "..".
const SEGMENT = /^[A-Za-z0-9._-]+$/;

export class StorageError extends Error {
  readonly code: "INVALID_KEY" | "KEY_OUT_OF_SCOPE" | "INVALID_TTL" | "INVALID_UPLOAD" | "IO";

  /** Messages never include keys, URLs or credentials. */
  constructor(code: StorageError["code"], message: string) {
    super(message);
    this.name = "StorageError";
    this.code = code;
  }
}

export function workspacePrefix(workspaceId: string): string {
  if (!UUID.test(workspaceId)) throw new StorageError("INVALID_KEY", "Invalid workspace ID.");
  return `workspaces/${workspaceId.toLowerCase()}/`;
}

/** Build `workspaces/<workspaceId>/<part>/<part>…`. Each part is a single safe path segment. */
export function buildKey(workspaceId: string, ...parts: string[]): string {
  const prefix = workspacePrefix(workspaceId);
  if (parts.length === 0) throw new StorageError("INVALID_KEY", "A key needs at least one part.");
  for (const part of parts) {
    if (!SEGMENT.test(part) || part === "." || part === "..") {
      throw new StorageError("INVALID_KEY", "Invalid key part.");
    }
  }
  return prefix + parts.join("/");
}

/** Throws unless `key` is a well-formed key inside `workspaceId`'s prefix. */
export function assertKeyInScope(workspaceId: string, key: string): void {
  const prefix = workspacePrefix(workspaceId);
  if (!key.startsWith(prefix)) {
    throw new StorageError("KEY_OUT_OF_SCOPE", "The key does not belong to this workspace.");
  }
  const rest = key.slice(prefix.length).split("/");
  if (rest.some((p) => !SEGMENT.test(p) || p === "." || p === "..")) {
    throw new StorageError("INVALID_KEY", "Invalid key.");
  }
}
