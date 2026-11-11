import "server-only";
import { getUserSummaries, listAuditEvents, type AuditCursor, type Scope } from "@ii/database";
import { errors } from "@ii/shared";

export type AuditEventView = {
  id: string;
  action: string;
  resourceType: string;
  resourceId: string | null;
  actor: { id: string; name: string | null; email: string } | null;
  metadata: Record<string, unknown>;
  createdAt: string;
};

/** Opaque keyset cursor: base64url of the last row's (created_at, id). */
export function encodeCursor(c: AuditCursor): string {
  return Buffer.from(JSON.stringify({ t: c.createdAt.toISOString(), id: c.id })).toString(
    "base64url",
  );
}

export function decodeCursor(raw: string): AuditCursor {
  try {
    const parsed = JSON.parse(Buffer.from(raw, "base64url").toString("utf8")) as {
      t?: unknown;
      id?: unknown;
    };
    const createdAt = new Date(String(parsed.t));
    const id = String(parsed.id);
    if (Number.isNaN(createdAt.getTime()) || !/^[0-9a-f-]{36}$/i.test(id))
      throw new Error("bad cursor");
    return { createdAt, id };
  } catch {
    throw errors.validation({
      in: "query",
      issues: [{ path: "cursor", message: "Invalid cursor" }],
    });
  }
}

export async function listAudit(
  scope: Scope,
  query: { cursor?: string; limit: number },
): Promise<{ events: AuditEventView[]; nextCursor: string | null }> {
  const page = await listAuditEvents(scope, {
    limit: query.limit,
    cursor: query.cursor ? decodeCursor(query.cursor) : null,
  });
  const actorIds = [
    ...new Set(page.events.map((e) => e.actorUserId).filter((x): x is string => !!x)),
  ];
  const people = await getUserSummaries(scope, actorIds);
  return {
    events: page.events.map((e) => {
      const p = e.actorUserId ? people.get(e.actorUserId) : undefined;
      return {
        id: e.id,
        action: e.action,
        resourceType: e.resourceType,
        resourceId: e.resourceId,
        // Former members are no longer visible under RLS; show them as unknown, not leaked.
        actor:
          e.actorUserId && p ? { id: e.actorUserId, name: p.displayName, email: p.email } : null,
        metadata: (e.metadata ?? {}) as Record<string, unknown>,
        createdAt: e.createdAt.toISOString(),
      };
    }),
    nextCursor: page.nextCursor ? encodeCursor(page.nextCursor) : null,
  };
}
