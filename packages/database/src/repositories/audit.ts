import { and, desc, eq, lt, or } from "drizzle-orm";
import type { Scope } from "../context";
import { auditEvents, type AuditEvent } from "../schema";

/**
 * Audit events (Requirement 9). Written inside the same transaction as the action they record.
 * Metadata must never contain secrets, tokens, URLs or candidate content.
 */

const FORBIDDEN_IN_KEY = /token|secret|password|cookie|authorization|transcript/i;
/** Short words matched as whole words of the key, so `rubricVersionId` isn't read as "cv". */
const FORBIDDEN_WORDS = new Set(["key", "keys", "url", "urls", "cv", "cvs"]);

function isForbiddenKey(k: string): boolean {
  if (FORBIDDEN_IN_KEY.test(k)) return true;
  const words = k
    .split(/[_\-\s.]+|(?<=[a-z0-9])(?=[A-Z])/)
    .map((w) => w.toLowerCase())
    .filter(Boolean);
  if (words.some((w) => FORBIDDEN_WORDS.has(w))) return true;
  // Run-together lower-case keys ("apikey", "signedurl", "cvtext").
  const lower = k.toLowerCase();
  return /(key|keys|url|urls)$/.test(lower) || /^cvs?($|[^a-z])|^cvtext/.test(lower);
}

export function assertSafeMetadata(metadata: Record<string, unknown>): void {
  for (const [k, v] of Object.entries(metadata)) {
    if (isForbiddenKey(k)) {
      throw new Error(`Audit metadata key "${k}" is not allowed`);
    }
    if (v !== null && typeof v === "object" && !Array.isArray(v)) {
      assertSafeMetadata(v as Record<string, unknown>);
    }
  }
}

export async function recordAudit(
  scope: Scope,
  event: {
    action: string;
    resourceType: string;
    resourceId?: string | null;
    metadata?: Record<string, unknown>;
  },
): Promise<void> {
  const metadata = event.metadata ?? {};
  assertSafeMetadata(metadata);
  await scope.tx.insert(auditEvents).values({
    workspaceId: scope.ctx.workspaceId,
    actorUserId: scope.ctx.userId,
    action: event.action,
    resourceType: event.resourceType,
    resourceId: event.resourceId ?? null,
    metadata,
  });
}

export type AuditCursor = { createdAt: Date; id: string };

/** Newest first, keyset-paginated on (created_at, id). */
export async function listAuditEvents(
  scope: Scope,
  opts: { limit?: number; cursor?: AuditCursor | null } = {},
): Promise<{ events: AuditEvent[]; nextCursor: AuditCursor | null }> {
  const limit = Math.min(Math.max(opts.limit ?? 50, 1), 200);
  const c = opts.cursor;
  const rows = await scope.tx
    .select()
    .from(auditEvents)
    .where(
      and(
        eq(auditEvents.workspaceId, scope.ctx.workspaceId),
        c
          ? or(
              lt(auditEvents.createdAt, c.createdAt),
              and(eq(auditEvents.createdAt, c.createdAt), lt(auditEvents.id, c.id)),
            )
          : undefined,
      ),
    )
    .orderBy(desc(auditEvents.createdAt), desc(auditEvents.id))
    .limit(limit + 1);

  const events = rows.slice(0, limit);
  const last = events[events.length - 1];
  return {
    events,
    nextCursor: rows.length > limit && last ? { createdAt: last.createdAt, id: last.id } : null,
  };
}
