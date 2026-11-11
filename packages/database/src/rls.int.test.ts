import { randomUUID } from "node:crypto";
import { readFile } from "node:fs/promises";
import { eq, sql } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { authUser } from "./auth-schema";
import { createDatabase, type Database } from "./client";
import { withUser, withWorkspace } from "./context";
import { recordAudit, listAuditEvents } from "./repositories/audit";
import { insertInvitation } from "./repositories/invitations";
import {
  findInvitationByTokenHash,
  getMembership,
  listMyWorkspaces,
  upsertUser,
} from "./repositories/lookups";
import { getMembershipById, insertMembership, listMembers } from "./repositories/memberships";
import { getSelf } from "./repositories/users";
import { getWorkspace, insertWorkspace } from "./repositories/workspaces";
import { auditEvents, invitations, users, workspaceMemberships, workspaces } from "./schema";

const urls = inject("db");
let app: ReturnType<typeof createDatabase>;
let db: Database;

type Fixture = {
  tag: string;
  workspaceId: string;
  ownerId: string;
  memberId: string;
  ownerMembershipId: string;
};

async function makeWorkspace(tag: string): Promise<Fixture> {
  const ownerId = await upsertUser(db, {
    authProviderId: `test|${tag}-owner`,
    email: `${tag}-owner@test.dev`,
  });
  const memberId = await upsertUser(db, {
    authProviderId: `test|${tag}-member`,
    email: `${tag}-member@test.dev`,
  });
  const workspaceId = randomUUID();
  const ownerMembershipId = await withWorkspace(db, { workspaceId, userId: ownerId }, async (s) => {
    await insertWorkspace(s, { name: `WS ${tag}`, slug: `ws-${tag}` });
    const m = await insertMembership(s, { userId: ownerId, role: "owner" });
    await insertMembership(s, { userId: memberId, role: "interviewer" });
    await insertInvitation(s, {
      email: `${tag}-invitee@test.dev`,
      role: "recruiter",
      tokenHash: `hash-${tag}`,
      invitedBy: ownerId,
      expiresAt: new Date(Date.now() + 86_400_000),
    });
    await recordAudit(s, {
      action: "workspace.created",
      resourceType: "workspace",
      resourceId: workspaceId,
    });
    return m.id;
  });
  return { tag, workspaceId, ownerId, memberId, ownerMembershipId };
}

let A: Fixture;
let B: Fixture;

/** Drizzle wraps driver errors ("Failed query: ..."); assert on the PostgreSQL error itself. */
async function expectPgError(promise: Promise<unknown>, pattern: RegExp): Promise<void> {
  const err = await promise.then(
    () => null,
    (e: unknown) => e,
  );
  expect(err, "expected the query to fail").not.toBeNull();
  const cause = (err as { cause?: { message?: string } }).cause;
  expect(cause?.message ?? (err as Error).message).toMatch(pattern);
}

beforeAll(async () => {
  app = createDatabase(urls.appUrl, { max: 1 }); // one connection: proves settings don't leak
  db = app.db;
  A = await makeWorkspace(`a${Date.now()}`);
  B = await makeWorkspace(`b${Date.now()}`);
});

afterAll(async () => {
  await app?.close();
});

describe("migrations", () => {
  it("applied every migration in the journal", async () => {
    const journal = JSON.parse(
      await readFile(new URL("../drizzle/meta/_journal.json", import.meta.url), "utf8"),
    ) as { entries: unknown[] };
    const mig = createDatabase(urls.migrationUrl, { max: 1 });
    const res = await mig.db.execute<{ n: number }>(
      sql`SELECT count(*)::int AS n FROM drizzle.__drizzle_migrations`,
    );
    await mig.close();
    expect(res.rows[0]?.n).toBe(journal.entries.length);
  });

  it("lets the app role use the auth schema, which has no tenant data", async () => {
    const id = `auth-${randomUUID()}`;
    await db.insert(authUser).values({ id, name: "A", email: `${id}@test.dev` });
    const rows = await db.select().from(authUser).where(eq(authUser.id, id));
    expect(rows).toHaveLength(1);
    await db.delete(authUser).where(eq(authUser.id, id));
  });
});

describe("row-level security", () => {
  it("returns no tenant rows without a workspace context", async () => {
    for (const table of [workspaces, workspaceMemberships, invitations, auditEvents]) {
      const rows = await db.select().from(table);
      expect(rows).toHaveLength(0);
    }
    expect(await db.select().from(users)).toHaveLength(0);
  });

  it("returns only the current workspace's rows", async () => {
    await withWorkspace(db, { workspaceId: A.workspaceId, userId: A.ownerId }, async (s) => {
      expect((await s.tx.select().from(workspaces)).map((w) => w.id)).toEqual([A.workspaceId]);
      const m = await s.tx.select().from(workspaceMemberships);
      expect(m).toHaveLength(2);
      expect(m.every((r) => r.workspaceId === A.workspaceId)).toBe(true);
      expect(
        (await s.tx.select().from(invitations)).every((r) => r.workspaceId === A.workspaceId),
      ).toBe(true);
      expect(
        (await s.tx.select().from(auditEvents)).every((r) => r.workspaceId === A.workspaceId),
      ).toBe(true);
    });
  });

  it("cannot read another workspace's rows by ID", async () => {
    await withWorkspace(db, { workspaceId: A.workspaceId, userId: A.ownerId }, async (s) => {
      expect(await getMembershipById(s, B.ownerMembershipId)).toBeNull();
      const rows = await s.tx.select().from(workspaces).where(eq(workspaces.id, B.workspaceId));
      expect(rows).toHaveLength(0);
    });
  });

  it("cannot update or delete another workspace's rows", async () => {
    await withWorkspace(db, { workspaceId: A.workspaceId, userId: A.ownerId }, async (s) => {
      const upd = await s.tx
        .update(workspaceMemberships)
        .set({ role: "interviewer" })
        .where(eq(workspaceMemberships.id, B.ownerMembershipId))
        .returning();
      expect(upd).toHaveLength(0);
      const del = await s.tx.delete(workspaces).where(eq(workspaces.id, B.workspaceId)).returning();
      expect(del).toHaveLength(0);
    });
    await withWorkspace(db, { workspaceId: B.workspaceId, userId: B.ownerId }, async (s) => {
      const m = await getMembershipById(s, B.ownerMembershipId);
      expect(m?.role).toBe("owner");
      expect(await getWorkspace(s)).not.toBeNull();
    });
  });

  it("rejects inserting a row for another workspace", async () => {
    await expectPgError(
      withWorkspace(db, { workspaceId: A.workspaceId, userId: A.ownerId }, async (s) => {
        await s.tx.insert(workspaceMemberships).values({
          workspaceId: B.workspaceId,
          userId: A.ownerId,
          role: "owner",
        });
      }),
      /row-level security/i,
    );
  });

  it("does not leak the workspace setting to the next transaction on the same connection", async () => {
    await withWorkspace(db, { workspaceId: A.workspaceId, userId: A.ownerId }, async () => {});
    expect(await db.select().from(workspaceMemberships)).toHaveLength(0);
  });

  it("keeps audit events append-only for the app role", async () => {
    await expectPgError(
      withWorkspace(db, { workspaceId: A.workspaceId, userId: A.ownerId }, (s) =>
        s.tx.update(auditEvents).set({ action: "tampered" }),
      ),
      /permission denied/i,
    );
    await expectPgError(
      withWorkspace(db, { workspaceId: A.workspaceId, userId: A.ownerId }, (s) =>
        s.tx.delete(auditEvents),
      ),
      /permission denied/i,
    );
  });

  it("does not let the app role insert users directly", async () => {
    await expectPgError(
      db.insert(users).values({ authProviderId: "x", email: "x@test.dev" }),
      /permission denied/i,
    );
  });

  it("shows users only from the current workspace, or yourself", async () => {
    await withWorkspace(db, { workspaceId: A.workspaceId, userId: A.ownerId }, async (s) => {
      const ids = (await s.tx.select({ id: users.id }).from(users)).map((u) => u.id).sort();
      expect(ids).toEqual([A.ownerId, A.memberId].sort());
      const members = await listMembers(s);
      expect(members.map((m) => m.userId).sort()).toEqual([A.ownerId, A.memberId].sort());
    });
    const self = await withUser(db, B.memberId, (s) => getSelf(s));
    expect(self?.id).toBe(B.memberId);
    const other = await withUser(db, B.memberId, (s) =>
      s.tx.select().from(users).where(eq(users.id, A.ownerId)),
    );
    expect(other).toHaveLength(0);
  });

  it("paginates audit events newest first within the workspace", async () => {
    await withWorkspace(db, { workspaceId: A.workspaceId, userId: A.ownerId }, async (s) => {
      for (let i = 0; i < 3; i++)
        await recordAudit(s, { action: `test.${i}`, resourceType: "test" });
    });
    await withWorkspace(db, { workspaceId: A.workspaceId, userId: A.ownerId }, async (s) => {
      const page1 = await listAuditEvents(s, { limit: 2 });
      expect(page1.events).toHaveLength(2);
      expect(page1.nextCursor).not.toBeNull();
      const page2 = await listAuditEvents(s, { limit: 2, cursor: page1.nextCursor });
      const all = [...page1.events, ...page2.events];
      expect(new Set(all.map((e) => e.id)).size).toBe(all.length);
      expect(all.every((e) => e.workspaceId === A.workspaceId)).toBe(true);
    });
  });
});

describe("SECURITY DEFINER lookups", () => {
  it("list_my_workspaces returns only the user's workspaces", async () => {
    const mine = await listMyWorkspaces(db, A.memberId);
    expect(mine.map((w) => w.workspaceId)).toEqual([A.workspaceId]);
    expect(mine[0]?.role).toBe("interviewer");
  });

  it("get_membership returns null for non-members", async () => {
    expect(await getMembership(db, A.ownerId, B.workspaceId)).toBeNull();
    expect((await getMembership(db, A.ownerId, A.workspaceId))?.role).toBe("owner");
  });

  it("find_invitation_by_token_hash returns only the exact match", async () => {
    const inv = await findInvitationByTokenHash(db, `hash-${B.tag}`);
    expect(inv?.workspaceId).toBe(B.workspaceId);
    expect(await findInvitationByTokenHash(db, "hash-does-not-exist")).toBeNull();
  });

  it("upsert_user lower-cases email and is idempotent per provider ID", async () => {
    const id1 = await upsertUser(db, { authProviderId: "test|upsert", email: "Mixed@Test.Dev" });
    const id2 = await upsertUser(db, {
      authProviderId: "test|upsert",
      email: "mixed@test.dev",
      displayName: "M",
    });
    expect(id1).toBe(id2);
    const self = await withUser(db, id1, (s) => getSelf(s));
    expect(self?.email).toBe("mixed@test.dev");
    expect(self?.displayName).toBe("M");
  });

  it("upsert_user returns the same ID without writing when nothing changed", async () => {
    const id = await upsertUser(db, {
      authProviderId: "test|fast",
      email: "fast@test.dev",
      displayName: "F",
    });
    const before = await withUser(db, id, (s) => getSelf(s));
    const again = await upsertUser(db, { authProviderId: "test|fast", email: "FAST@test.dev" });
    const after = await withUser(db, id, (s) => getSelf(s));
    expect(again).toBe(id);
    expect(after?.updatedAt.getTime()).toBe(before?.updatedAt.getTime());
    expect(after?.displayName).toBe("F");
  });

  it("upsert_user applies an email change from the auth provider", async () => {
    const id = await upsertUser(db, { authProviderId: "test|change", email: "old@test.dev" });
    const again = await upsertUser(db, { authProviderId: "test|change", email: "new@test.dev" });
    expect(again).toBe(id);
    const self = await withUser(db, id, (s) => getSelf(s));
    expect(self?.email).toBe("new@test.dev");
  });
});
